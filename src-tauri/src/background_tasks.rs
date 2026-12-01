use crate::bindings::BindingKey;
use crate::feedback;
use crate::midi_event_queue::log_queue_stats;
use crate::model::{BindingTarget, SessionInfo};
use crate::run_logger;
use crate::AppState;
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;
use tokio::time::sleep;

const MIDI_QUEUE_BATCH_DELAY: Duration = Duration::from_millis(4);
const FEEDBACK_SYNC_INTERVAL: Duration = Duration::from_millis(750);
const FOCUS_FEEDBACK_SYNC_INTERVAL: Duration = Duration::from_millis(250);
const OPTIONAL_FEEDBACK_RESEND_INTERVAL: Duration = Duration::from_secs(10);
const LEARN_COMMIT_CHECK_INTERVAL: Duration = Duration::from_millis(25);
const OSD_HIDE_CHECK_INTERVAL: Duration = Duration::from_millis(100);
const IDLE_BACKGROUND_INTERVAL: Duration = Duration::from_secs(1);

static MIDI_EVENT_QUEUE_NOTIFY: OnceLock<Arc<tokio::sync::Notify>> = OnceLock::new();

fn midi_event_queue_notify() -> Arc<tokio::sync::Notify> {
    MIDI_EVENT_QUEUE_NOTIFY
        .get_or_init(|| Arc::new(tokio::sync::Notify::new()))
        .clone()
}

pub(crate) fn notify_midi_event_queued() {
    midi_event_queue_notify().notify_one();
}

fn shutdown_requested(shutdown: &watch::Receiver<bool>) -> bool {
    *shutdown.borrow()
}

async fn sleep_or_shutdown(shutdown: &mut watch::Receiver<bool>, duration: Duration) -> bool {
    if shutdown_requested(shutdown) {
        return true;
    }

    tokio::select! {
        changed = shutdown.changed() => changed.is_err() || shutdown_requested(shutdown),
        _ = sleep(duration) => false,
    }
}

fn focused_sessions_match(left: &Option<SessionInfo>, right: &Option<SessionInfo>) -> bool {
    match (left, right) {
        (Some(left), Some(right)) => {
            left.id == right.id
                && left.display_name == right.display_name
                && left.application_key == right.application_key
                && left.process_name == right.process_name
                && left.process_path == right.process_path
                && left.icon_data == right.icon_data
                && left.is_muted == right.is_muted
                && left.is_master == right.is_master
                && (left.volume - right.volume).abs() < 0.0005
        }
        (None, None) => true,
        _ => false,
    }
}

fn profile_has_focus_target(profile: &crate::model::Profile) -> bool {
    profile.bindings.iter().any(|binding| {
        binding
            .normalized_targets_ref()
            .iter()
            .any(|target| matches!(target, BindingTarget::Focus))
    })
}

fn should_send_feedback(
    last_sent_feedback: &mut HashMap<(String, BindingKey), f32>,
    binding_id: &str,
    key: BindingKey,
    value: f32,
) -> bool {
    last_sent_feedback.insert((binding_id.to_owned(), key), value) != Some(value)
}

// The reconciliation gate covers draining and applying the whole batch, not
// just the device callback, so an old queued event cannot outlive a port swap.
fn dispatch_midi_batch(app_handle: &AppHandle) -> bool {
    let state = app_handle.state::<AppState>();
    let Ok(_dispatch) = state.midi_dispatch_lock.lock() else {
        return false;
    };
    let (events, stats) = state
        .midi_event_queue
        .lock()
        .map(|mut queue| {
            #[cfg(not(feature = "perf-audit"))]
            let events = queue.drain();
            #[cfg(feature = "perf-audit")]
            let events = queue.drain_audited();
            let stats = queue.take_stats();
            (events, stats)
        })
        .unwrap_or_default();

    let had_events = !events.is_empty();
    log_queue_stats(stats);

    for event in events {
        #[cfg(feature = "perf-audit")]
        let (event, audit_token) = event;
        #[cfg(feature = "perf-audit")]
        let dispatched_at = Instant::now();
        #[cfg(feature = "perf-audit")]
        {
            let mut payload = audit_token.identity();
            payload["enqueue_to_dispatch_us"] = serde_json::json!(dispatched_at
                .saturating_duration_since(audit_token.at)
                .as_micros()
                .min(u64::MAX as u128)
                as u64);
            let _ = app_handle.emit("perf_audit_midi_dispatch", payload);
        }
        let _ = app_handle.emit("midi_event", &event);
        #[cfg(feature = "perf-audit")]
        let action_scope = crate::perf_audit::MidiActionScope::begin(audit_token, dispatched_at);
        let result = state.apply_midi_event(app_handle, event);
        #[cfg(feature = "perf-audit")]
        {
            let _ = app_handle.emit(
                "perf_audit_midi_outcome",
                action_scope.finish(result.is_err()),
            );
        }
        if let Err(err) = result {
            run_logger::error(
                "midi_queue",
                "event_apply_failed",
                &format!("error={}", err),
            );
        }
    }
    had_events
}

pub(crate) fn spawn_midi_event_queue_loop(
    app_handle: AppHandle,
    mut shutdown: watch::Receiver<bool>,
) -> JoinHandle<()> {
    tauri::async_runtime::spawn(async move {
        let notify = midi_event_queue_notify();
        loop {
            if shutdown_requested(&shutdown) {
                break;
            }

            let had_events = dispatch_midi_batch(&app_handle);
            if !had_events {
                tokio::select! {
                    changed = shutdown.changed() => {
                        if changed.is_err() || shutdown_requested(&shutdown) { break; }
                    }
                    _ = notify.notified() => {}
                }
                if sleep_or_shutdown(&mut shutdown, MIDI_QUEUE_BATCH_DELAY).await {
                    break;
                }
                continue;
            }
            if had_events && sleep_or_shutdown(&mut shutdown, MIDI_QUEUE_BATCH_DELAY).await {
                break;
            }
        }
        run_logger::info("app", "midi_event_queue_loop_stopped", "");
    })
}

pub(crate) fn spawn_virtual_audio_refresh_loop(
    app_handle: AppHandle,
    mut shutdown: watch::Receiver<bool>,
) -> JoinHandle<()> {
    tauri::async_runtime::spawn(async move {
        loop {
            if shutdown_requested(&shutdown) {
                break;
            }

            let runtime = app_handle.state::<AppState>().virtual_audio.clone();
            match tauri::async_runtime::spawn_blocking(move || runtime.refresh()).await {
                Ok(Ok(())) => {}
                Ok(Err(error)) => {
                    run_logger::warn("virtual_audio", "background_refresh_failed", &error)
                }
                Err(error) => run_logger::warn(
                    "virtual_audio",
                    "background_refresh_task_failed",
                    &format!("error={error}"),
                ),
            }

            if sleep_or_shutdown(&mut shutdown, IDLE_BACKGROUND_INTERVAL).await {
                break;
            }
        }
        run_logger::info("app", "virtual_audio_refresh_loop_stopped", "");
    })
}

pub(crate) fn spawn_feedback_refresh_loop(
    app_handle: AppHandle,
    mut shutdown: watch::Receiver<bool>,
) -> JoinHandle<()> {
    tauri::async_runtime::spawn(async move {
        let mut last_focused_session: Option<SessionInfo> = None;
        let mut last_feedback_sync = Instant::now()
            .checked_sub(FEEDBACK_SYNC_INTERVAL)
            .unwrap_or_else(Instant::now);
        let mut last_periodic_feedback = Instant::now();
        let mut last_learn_commit_check = Instant::now()
            .checked_sub(LEARN_COMMIT_CHECK_INTERVAL)
            .unwrap_or_else(Instant::now);
        let mut last_osd_hide_check = Instant::now()
            .checked_sub(OSD_HIDE_CHECK_INTERVAL)
            .unwrap_or_else(Instant::now);
        let mut last_feedback_context = Default::default();
        let mut last_profile = None;
        let mut last_sent_feedback: HashMap<(String, BindingKey), f32> = HashMap::new();

        loop {
            if shutdown_requested(&shutdown) {
                break;
            }

            let loop_started = Instant::now();
            let state = app_handle.state::<AppState>();

            if last_learn_commit_check.elapsed() >= LEARN_COMMIT_CHECK_INTERVAL {
                last_learn_commit_check = loop_started;
                if let Ok(mut learning) = state.midi_learning.lock() {
                    learning.settle_candidate();
                }
            }

            let profile = state
                .active_profile
                .lock()
                .ok()
                .and_then(|profile| profile.clone());
            let profile_active = profile.is_some();
            if !profile_active && state.solo.is_active() {
                let _ = crate::solo::reset(&app_handle, &state).await;
            }
            if let Some(profile) = profile.as_ref() {
                let sync_interval = if profile_has_focus_target(profile) || state.solo.is_active() {
                    FOCUS_FEEDBACK_SYNC_INTERVAL
                } else {
                    FEEDBACK_SYNC_INTERVAL
                };

                if last_feedback_sync.elapsed() >= sync_interval {
                    last_feedback_sync = loop_started;
                    if !state.solo.valid_in(profile) {
                        if let Err(error) = crate::solo::reset(&app_handle, &state).await {
                            run_logger::warn("solo", "restore_failed", &error);
                        }
                        let _ = app_handle.emit("binding_solo_reset", ());
                    }
                    state.solo.reconcile(&state);

                    let context = state
                        .midi
                        .lock()
                        .map(|midi| midi.feedback_context())
                        .unwrap_or_default();
                    let context_changed = context != last_feedback_context
                        || last_profile
                            .as_ref()
                            .is_none_or(|old| !Arc::ptr_eq(old, profile));
                    last_profile = Some(Arc::clone(profile));
                    if context_changed {
                        last_feedback_context = context;
                        last_sent_feedback.clear();
                    }

                    let periodic =
                        last_periodic_feedback.elapsed() >= OPTIONAL_FEEDBACK_RESEND_INTERVAL;
                    if periodic {
                        last_periodic_feedback = loop_started;
                    }

                    let feedback_snapshot = state.sync_feedback_values(profile);
                    if let Err(error) = crate::profile_target_state::checkpoint(&state) {
                        run_logger::warn("profiles", "state_checkpoint_failed", &error);
                    }
                    if profile_has_focus_target(profile)
                        && !focused_sessions_match(
                            &last_focused_session,
                            &feedback_snapshot.focused_session,
                        )
                    {
                        last_focused_session = feedback_snapshot.focused_session.clone();
                        let _ = app_handle.emit("focused_session_update", &last_focused_session);
                    }
                    let feedback_snapshot = state
                        .feedback_values
                        .lock()
                        .map(|values| values.clone())
                        .unwrap_or_default();

                    if let Some(mut midi) = feedback::midi_for_profile(&state, Some(profile)) {
                        for binding in &profile.bindings {
                            let key = BindingKey::from_binding(binding);
                            if binding.has_value_feedback() {
                                if let Some(volume) = feedback_snapshot.get(&key).cloned() {
                                    let output_key =
                                        feedback::binding_feedback_control_key(binding)
                                            .to_binding_key();
                                    if should_send_feedback(
                                        &mut last_sent_feedback,
                                        &binding.id,
                                        output_key,
                                        volume,
                                    ) {
                                        if binding.is_button_binding() {
                                            let _ =
                                                midi.send_binding_light_feedback(binding, volume);
                                        } else {
                                            let _ = midi.send_binding_feedback(binding, volume);
                                        }
                                    }
                                }
                            }
                            let modifiers =
                                binding
                                    .modifier_controls()
                                    .filter_map(|(kind, control, _)| {
                                        let address =
                                            feedback::FeedbackControlKey::from_aux(control);
                                        let value = feedback_snapshot
                                            .get(&address.to_binding_key())
                                            .copied();
                                        match kind {
                                            crate::model::FaderModifierKind::Mute => {
                                                value.map(|v| (address, v))
                                            }
                                            crate::model::FaderModifierKind::Solo => {
                                                Some((address, value.unwrap_or(0.0)))
                                            }
                                            crate::model::FaderModifierKind::Assign => None,
                                        }
                                    });
                            for (control, value) in feedback::assign_buttons_feedback(binding)
                                .into_iter()
                                .chain(modifiers)
                            {
                                let output_key = control.to_binding_key();
                                if should_send_feedback(
                                    &mut last_sent_feedback,
                                    &binding.id,
                                    output_key,
                                    value,
                                ) {
                                    let _ = midi.send_feedback(
                                        &control.device_id,
                                        control.channel,
                                        control.controller,
                                        value,
                                        control.msg_type,
                                    );
                                }
                            }
                        }
                        midi.refresh_pending_feedback(periodic);
                    }
                }
            } else {
                last_focused_session = None;
                last_feedback_context = Default::default();
                last_profile = None;
                last_sent_feedback.clear();
            }

            if last_osd_hide_check.elapsed() >= OSD_HIDE_CHECK_INTERVAL {
                last_osd_hide_check = loop_started;
                let settings_enabled = state
                    .osd_settings
                    .lock()
                    .map(|settings| settings.enabled)
                    .unwrap_or(true);
                if settings_enabled {
                    let should_hide = state
                        .osd_last_update
                        .lock()
                        .ok()
                        .and_then(|value| {
                            value.map(|time| time.elapsed() > Duration::from_millis(1200))
                        })
                        .unwrap_or(false);
                    if should_hide {
                        if let Some(osd_window) = app_handle.get_webview_window("osd") {
                            crate::osd_window::set_osd_visible(&osd_window, false);
                        }
                        if let Ok(mut guard) = state.osd_last_update.lock() {
                            *guard = None;
                        }
                    }
                }
            }

            let learn_active = state
                .midi_learning
                .lock()
                .map(|learning| learning.is_listening())
                .unwrap_or(false);
            let osd_active = state
                .osd_last_update
                .lock()
                .map(|last_update| last_update.is_some())
                .unwrap_or(false);
            let active_profile_has_focus_target = state
                .active_profile
                .lock()
                .ok()
                .and_then(|profile| {
                    profile
                        .as_ref()
                        .map(|snapshot| profile_has_focus_target(snapshot))
                })
                .unwrap_or(false);

            let next_sleep = if learn_active {
                LEARN_COMMIT_CHECK_INTERVAL
            } else if osd_active {
                OSD_HIDE_CHECK_INTERVAL
            } else if active_profile_has_focus_target {
                FOCUS_FEEDBACK_SYNC_INTERVAL
            } else if profile_active {
                FEEDBACK_SYNC_INTERVAL
            } else {
                IDLE_BACKGROUND_INTERVAL
            };

            if sleep_or_shutdown(&mut shutdown, next_sleep).await {
                break;
            }
        }
        run_logger::info("app", "feedback_refresh_loop_stopped", "");
    })
}
