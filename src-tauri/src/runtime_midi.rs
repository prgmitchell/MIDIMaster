mod button_state;
use crate::binding_actions;
use crate::bindings::{apply_midi_event as apply_binding_midi_event, BindingKey};
use crate::feedback::{self, FeedbackSendOptions};
use crate::model::{self, MidiEvent};
use crate::run_logger;
use crate::AppState;
pub(crate) use button_state::MidiDispatch;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

mod actions;
mod aux_controls;

fn send_immediate_button_light_feedback(
    state: &AppState,
    binding: &model::Binding,
    value: f32,
    context: &'static str,
) {
    feedback::send_button_light_feedback_to_binding(
        state,
        binding,
        FeedbackSendOptions {
            value,
            silent: false,
            force_hardware_feedback: true,
            context,
        },
    );
}

fn emit_macro_button_feedback(
    dispatch: &mut MidiDispatch,
    state: &AppState,
    app: &AppHandle,
    binding: &model::Binding,
    key: &BindingKey,
    input_active: bool,
) {
    let feedback_value = dispatch.activity(state, binding, input_active, "macro_button");
    state.set_binding_action_value(key, feedback_value);
    let _ = app.emit(
        "volume_update",
        serde_json::json!({
            "target": model::BindingTarget::Macro,
            "volume": feedback_value,
            "binding_id": binding.id,
            "source": "macro_feedback",
        }),
    );
}

// Keep raw input available for learn and live previews. Only the native
// dispatcher interprets a control, decodes relative input and applies curves.
#[derive(serde::Serialize)]
struct MonitorEvent<'a> {
    #[serde(flatten)]
    event: &'a MidiEvent,
    #[serde(skip_serializing_if = "Option::is_none")]
    mapped: Option<MappedInput>,
    #[serde(skip)]
    sent: bool,
}

impl MonitorEvent<'_> {
    fn emit_once(&mut self, app: &AppHandle) {
        if !self.sent {
            self.sent = app.emit("midi_event", &*self).is_ok();
        }
    }
}

#[derive(serde::Serialize)]
struct MappedInput {
    profile: String,
    binding_id: String,
    button: bool,
    position: f32,
    toggle: Option<bool>,
}

pub(crate) fn apply_midi_event(
    dispatch: &mut MidiDispatch,
    state: &AppState,
    app: &AppHandle,
    event: MidiEvent,
) -> Result<(), String> {
    let mut monitor = MonitorEvent {
        event: &event,
        mapped: None,
        sent: false,
    };
    let result = dispatch_input(dispatch, state, app, &mut monitor);
    monitor.emit_once(app);
    result
}

fn dispatch_input(
    dispatch: &mut MidiDispatch,
    state: &AppState,
    app: &AppHandle,
    monitor: &mut MonitorEvent<'_>,
) -> Result<(), String> {
    let event = monitor.event;
    if state
        .midi_learning
        .lock()
        .map_err(|_| "Lock poisoned")?
        .receive(event)
    {
        return Ok(());
    }

    let Some(profile) = state.active_snapshot()? else {
        return Ok(());
    };
    let key = BindingKey::from_event(event);
    let binding = match profile.find_binding(&key, false).or_else(|| {
        let single_route = state
            .midi
            .lock()
            .is_ok_and(|midi| midi.active_route_count() <= 1);
        profile.find_binding(&key, single_route)
    }) {
        Some(binding) => binding,
        None => {
            aux_controls::handle_aux_or_unmatched(dispatch, state, app, &profile, &key, event)?;
            return Ok(());
        }
    };
    // A stale-device fallback still belongs to the configured logical control.
    let key = if key.device_id == binding.device_id {
        key
    } else {
        BindingKey::from_binding(binding)
    };
    let targets = binding.normalized_targets_ref();
    if targets.is_empty() {
        run_logger::warn(
            "bindings",
            "binding_has_no_targets",
            &format!("binding_id={} action={:?}", binding.id, binding.action),
        );
        return Ok(());
    }
    if !state.binding_has_available_target(binding) {
        if binding.is_button_binding() {
            dispatch.cancel_light(&key);
            state.set_binding_action_value(&key, 0.0);
            send_immediate_button_light_feedback(state, binding, 0.0, "integration_unavailable");
        }
        run_logger::debug(
            "bindings",
            "binding_targets_unavailable",
            &format!("binding_id={} targets={}", binding.id, targets.len()),
        );
        return Ok(());
    }
    if run_logger::debug_logging_enabled() {
        run_logger::debug(
            "bindings",
            "event_matched",
            &format!(
                "binding_id={} action={:?} targets={} device_id={} channel={} controller={} value={} value_14={:?} control_kind={:?} msg_type={:?}",
                binding.id, binding.action, targets.len(), event.device_id, event.channel,
                event.controller, event.value, event.value_14, binding.control_kind, binding.control.msg_type
            ),
        );
    }

    let volume = {
        let mut states = state.binding_state.lock().map_err(|_| "Lock poisoned")?;
        let state = states.entry(key.clone()).or_default();
        apply_binding_midi_event(binding, event, state)
    };

    let volume = match volume {
        Some(v) => v,
        None => return Ok(()),
    };

    let mapped = monitor.mapped.insert(MappedInput {
        profile: profile.name.clone(),
        binding_id: binding.id.clone(),
        button: binding.is_button_binding(),
        position: volume,
        toggle: None,
    });
    if binding.is_button_binding() {
        dispatch.cancel_light(&key);
    }

    if binding.is_button_binding()
        && targets
            .iter()
            .all(|target| matches!(target, model::BindingTarget::Unset))
    {
        let feedback_value = if event.value > 0 { 1.0 } else { 0.0 };
        state.set_binding_action_value(&key, feedback_value);
        send_immediate_button_light_feedback(state, binding, feedback_value, "unassigned_button");
        run_logger::debug(
            "bindings",
            "unassigned_button_activity_feedback",
            &format!("binding_id={} value={}", binding.id, feedback_value),
        );
        return Ok(());
    }

    actions::trigger_supplemental_soundboard(state, app, binding, targets, event);

    let has_macro_target = targets
        .iter()
        .any(|target| matches!(target, model::BindingTarget::Macro));
    if has_macro_target {
        if !binding.is_button_binding() {
            run_logger::warn(
                "bindings",
                "macro_non_button_ignored",
                &format!("binding_id={}", binding.id),
            );
            return Ok(());
        }

        let input_active = event.value > 0;
        if matches!(binding.action, model::BindingAction::Macro) {
            emit_macro_button_feedback(dispatch, state, app, binding, &key, input_active);
        }
        if input_active {
            #[cfg(feature = "perf-audit")]
            crate::perf_audit::record_unverified_action();
            crate::binding_services::spawn_macro_binding(app.clone(), binding.id.clone(), false);
        }
        if matches!(binding.action, model::BindingAction::Macro) {
            if !input_active {
                run_logger::debug(
                    "bindings",
                    "macro_release_ignored",
                    &format!("binding_id={}", binding.id),
                );
            }
            return Ok(());
        }
        if !input_active {
            run_logger::debug(
                "bindings",
                "supplemental_macro_release_ignored",
                &format!("binding_id={}", binding.id),
            );
        }
    }

    if actions::handle_special_action(dispatch, state, app, binding, targets, event)? {
        return Ok(());
    }

    if binding_actions::action_is_stateful_integration_toggle(&binding.action) {
        let active = event.value > 0;
        if !active && binding.mute_behavior == model::MuteBehavior::ToggleOnPress {
            if binding.feedback_enabled {
                dispatch.restore_latch(&key, None);
            }
            return Ok(());
        }

        let mute = binding.action == model::BindingAction::ToggleMute;
        let current = if mute {
            state.current_binding_toggle_state(targets, &key)
        } else {
            state
                .binding_action_value(&key)
                .is_some_and(|value| value > 0.5)
        };
        let Some(next) = dispatch.toggle(&key, &binding.mute_behavior, active, current) else {
            return Ok(());
        };
        let value = if next { 1.0 } else { 0.0 };
        let outcome = binding_actions::execute_target_action(
            app,
            state,
            binding,
            &binding.action,
            value,
            binding_actions::ActionExecutionContext {
                integrations_only: !mute,
                ..binding_actions::ActionExecutionContext::local("bindings")
            },
        )?;
        if !outcome.applied() {
            run_logger::warn(
                "bindings",
                "toggle_no_target_applied",
                &format!(
                    "binding_id={} action={:?} targets={}",
                    binding.id,
                    binding.action,
                    targets.len()
                ),
            );
            return Ok(());
        }
        mapped.toggle = Some(next);
        state.set_binding_action_value(&key, value);
        let light = state
            .button_light_feedback_value(binding, Some(active), Some(next))
            .unwrap_or(value);
        send_immediate_button_light_feedback(state, binding, light, "toggle");
        if mute {
            if let Ok(mut last_update) = state.osd_last_update.lock() {
                *last_update = Some(Instant::now());
            }
            actions::emit_mute_updates(state, app, binding, &outcome.applied_target_indices, next);
        }
        return Ok(());
    }

    if binding_actions::action_is_momentary_integration_action(&binding.action) {
        if event.value > 0
            && !binding_actions::execute_target_action(
                app,
                state,
                binding,
                &binding.action,
                1.0,
                binding_actions::ActionExecutionContext {
                    integrations_only: true,
                    ..binding_actions::ActionExecutionContext::local("bindings")
                },
            )?
            .applied()
        {
            run_logger::warn(
                "bindings",
                "momentary_integration_no_target_applied",
                &format!("binding_id={} targets={}", binding.id, targets.len()),
            );
            return Ok(());
        }
        dispatch.activity(state, binding, event.value > 0, "momentary_integration");
        return Ok(());
    }

    let integration_button_feedback_owned = binding.is_button_binding()
        && targets
            .iter()
            .any(|target| target.integration_button_kind().is_some());
    let button_event = if integration_button_feedback_owned {
        dispatch.integration_event(&key, &binding.mute_behavior, event.value > 0)
    } else {
        None
    };
    let outcome = binding_actions::execute_target_action(
        app,
        state,
        binding,
        &model::BindingAction::Volume,
        volume,
        binding_actions::ActionExecutionContext {
            integrations_only: false,
            source: Some(if integration_button_feedback_owned {
                "midi_button"
            } else {
                "midi_fader"
            }),
            source_sequence: None,
            log_target: "bindings",
            midi_input: Some(binding_actions::MidiActionInput {
                active: event.value > 0,
                button_event,
            }),
        },
    )?;
    if !outcome.applied() {
        if outcome.skipped_button_integration_event {
            return Ok(());
        }
        run_logger::warn(
            "bindings",
            "volume_no_target_applied",
            &format!("binding_id={} targets={}", binding.id, targets.len()),
        );
        return Ok(());
    }

    if let Ok(mut last_update) = state.osd_last_update.lock() {
        *last_update = Some(Instant::now());
    }

    if outcome.integration_button_feedback_owned {
        return Ok(());
    }
    if binding.is_button_binding() {
        dispatch.activity(state, binding, event.value > 0, "button_volume");
    } else {
        // Queue the slider position before its target feedback. Otherwise a
        // frame boundary can separate the echo from the input that suppresses it.
        monitor.emit_once(app);
        let output_key = feedback::binding_feedback_control_key(binding);
        if let Ok(mut feedback) = state.feedback_values.lock() {
            feedback.insert(key.clone(), volume);
            if binding.feedback_enabled && output_key != key {
                feedback.insert(output_key, volume);
            }
        }
        if let Ok(mut midi) = state.midi.lock() {
            let _ =
                midi.with_forced_feedback(true, |midi| midi.send_binding_feedback(binding, volume));
        }
    }
    let settings_enabled = state
        .osd_settings
        .lock()
        .map(|settings| settings.enabled)
        .unwrap_or(true);
    let binding_primary_target = outcome
        .applied_target_indices
        .first()
        .map(|&index| &targets[index]);
    for index in outcome.applied_target_indices {
        let target = &targets[index];
        let focus_session = if matches!(target, model::BindingTarget::Focus) {
            state.audio.focused_session().ok().flatten()
        } else {
            None
        };
        let payload = crate::binding_events::binding_event_payload(
            binding,
            binding_primary_target,
            serde_json::json!({
              "target": target,
              "volume": volume,
              "focus_session": focus_session,
            }),
        );
        let _ = app.emit("volume_update", &payload);
        if settings_enabled {
            AppState::emit_osd_update(app, state, &payload, false);
        }
    }

    Ok(())
}
