use crate::midi_reconciliation::{
    opening_existing_assignment, reconciled_profile, safe_routes, same_connection,
};
use crate::run_logger;
use crate::{
    midi::MidiConnectionHealth,
    model::{DeviceInfo, MidiDeviceRoute, Profile},
    AppState,
};
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiRouteApplyFailure {
    route: MidiDeviceRoute,
    reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiRouteApplyResult {
    connected_routes: Vec<MidiDeviceRoute>,
    failed_routes: Vec<MidiRouteApplyFailure>,
    complete: bool,
    profile: Option<Profile>,
}

fn emit_midi_connection_status(
    app: &AppHandle,
    input_device_id: &str,
    output_device_id: &str,
    state: &str,
    reason: &str,
) {
    let _ = app.emit(
        "midi_connection_status",
        serde_json::json!({
            "inputDeviceId": input_device_id,
            "outputDeviceId": output_device_id,
            "state": state,
            "reason": reason,
        }),
    );
}

fn route_status_json(routes: &[MidiDeviceRoute]) -> Vec<serde_json::Value> {
    routes
        .iter()
        .filter_map(|route| route.normalized())
        .map(|route| {
            serde_json::json!({
                "inputDeviceId": route.input_id().unwrap_or_default(),
                "outputDeviceId": route.output_id().unwrap_or_default(),
                "inputDeviceName": route.input_device_name.as_deref().unwrap_or_default(),
                "outputDeviceName": route.output_device_name.as_deref().unwrap_or_default(),
                "enabled": route.enabled,
                "periodicFeedback": route.periodic_feedback,
            })
        })
        .collect()
}

fn routes_from_pairs(pairs: Vec<(String, String)>) -> Vec<MidiDeviceRoute> {
    pairs
        .into_iter()
        .map(|(input_device_id, output_device_id)| MidiDeviceRoute {
            input_device_id: Some(input_device_id),
            output_device_id: Some(output_device_id),
            input_device_name: None,
            output_device_name: None,
            enabled: true,
            periodic_feedback: false,
        })
        .collect()
}

fn emit_midi_routes_connection_status(
    app: &AppHandle,
    routes: &[MidiDeviceRoute],
    state: &str,
    reason: &str,
) {
    let normalized_routes = route_status_json(routes);
    let route_count = normalized_routes.len();
    let first = normalized_routes.first();
    let _ = app.emit(
        "midi_connection_status",
        serde_json::json!({
            "inputDeviceId": first
                .and_then(|route| route.get("inputDeviceId"))
                .and_then(|value| value.as_str())
                .unwrap_or_default(),
            "outputDeviceId": first
                .and_then(|route| route.get("outputDeviceId"))
                .and_then(|value| value.as_str())
                .unwrap_or_default(),
            "routes": normalized_routes,
            "routeCount": route_count,
            "state": state,
            "reason": reason,
        }),
    );
}

fn midi_event_callback(
    app_handle: AppHandle,
) -> Arc<dyn Fn(crate::model::MidiEvent) + Send + Sync + 'static> {
    Arc::new(move |event| {
        let state = app_handle.state::<AppState>();
        if let Err(error) = state.enqueue_midi(event) {
            run_logger::error("midi_queue", "enqueue_failed", &error);
        }
    })
}

#[tauri::command]
pub fn list_midi_devices(state: State<AppState>) -> Result<Vec<DeviceInfo>, String> {
    state
        .midi
        .lock()
        .map_err(|_| "Lock poisoned".to_string())?
        .list_devices()
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn list_midi_output_devices(state: State<AppState>) -> Result<Vec<DeviceInfo>, String> {
    state
        .midi
        .lock()
        .map_err(|_| "Lock poisoned".to_string())?
        .list_output_devices()
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn get_midi_connection_health(state: State<AppState>) -> Result<MidiConnectionHealth, String> {
    let mut midi = state.midi.lock().map_err(|_| "Lock poisoned".to_string())?;
    Ok(midi.connection_health())
}

#[tauri::command]
pub fn get_midi_route_health(state: State<AppState>) -> Result<Vec<MidiConnectionHealth>, String> {
    let mut midi = state.midi.lock().map_err(|_| "Lock poisoned".to_string())?;
    Ok(midi.route_health())
}

#[tauri::command]
pub fn start_midi_device(
    app: AppHandle,
    state: State<AppState>,
    input_device_id: String,
    output_device_id: String,
) -> Result<MidiRouteApplyResult, String> {
    run_logger::info(
        "midi_cmd",
        "start_requested",
        &format!(
            "input_device_id={} output_device_id={}",
            input_device_id, output_device_id
        ),
    );
    let route = MidiDeviceRoute {
        input_device_id: Some(input_device_id.clone()),
        output_device_id: Some(output_device_id.clone()),
        input_device_name: None,
        output_device_name: None,
        enabled: true,
        periodic_feedback: false,
    };
    start_midi_device_routes(app, state, vec![route], None, None, None)
}

#[tauri::command]
pub fn start_midi_device_routes(
    app: AppHandle,
    state: State<AppState>,
    routes: Vec<MidiDeviceRoute>,
    force: Option<bool>,
    desired_routes: Option<Vec<MidiDeviceRoute>>,
    expected_profile_name: Option<String>,
) -> Result<MidiRouteApplyResult, String> {
    // Dispatch holds this same gate before draining a batch. No drained old-port
    // events can cross the durable profile/connection transition.
    let mut dispatch = state.midi_dispatch.lock().map_err(|_| "Lock poisoned")?;
    let mut profile_guard = state.active_profile.lock().map_err(|_| "Lock poisoned")?;
    let original = profile_guard.clone();
    if let Some(expected) = expected_profile_name.as_deref() {
        if original.as_ref().map(|p| p.name.as_str()) != Some(expected) {
            return Err("Active profile changed before MIDI reconciliation".into());
        }
    }
    let desired = desired_routes.unwrap_or_else(|| routes.clone());
    let desired = desired
        .iter()
        .filter_map(MidiDeviceRoute::normalized)
        .collect::<Vec<_>>();
    let requested = routes
        .iter()
        .filter_map(MidiDeviceRoute::normalized)
        .filter(|r| r.enabled)
        .collect::<Vec<_>>();
    let permitted = original
        .as_ref()
        .map(|p| safe_routes(p, &requested))
        .unwrap_or_else(|| requested.clone());
    emit_midi_routes_connection_status(&app, &requested, "reconnecting", "start_requested");

    let mut midi = state.midi.lock().map_err(|_| "Lock poisoned")?;
    let before = midi.active_route_details();
    let saved = original
        .as_ref()
        .map(|p| p.midi_device_preference.normalized_routes())
        .unwrap_or_default();
    let affected = saved
        .iter()
        .chain(before.iter())
        .chain(requested.iter())
        .filter(|r| {
            force.unwrap_or(false)
                || !before.iter().any(|old| same_connection(old, r))
                || !permitted.iter().any(|next| same_connection(next, r))
        })
        .filter_map(|r| r.input_id().map(str::to_string))
        .collect::<std::collections::HashSet<_>>();
    let mut retired = std::collections::HashSet::new();
    for id in &affected {
        // A first open has no old events to discard. Preserve early plugin
        // feedback and input arriving from the newly opened handle.
        if midi.stop_route(id).is_some()
            || force.unwrap_or(false)
            || !opening_existing_assignment(id, &saved, &desired)
        {
            retired.insert(id.as_str());
        }
    }
    midi.allow_single_route_fallback = original
        .as_ref()
        .is_some_and(|p| p.allow_single_device_fallback)
        && desired.len() <= 1;
    let apply_result = midi.set_device_routes(
        &permitted,
        midi_event_callback(app.clone()),
        force.unwrap_or(false),
    );
    let opened = midi.active_route_details();
    let requested_opened = opened
        .iter()
        .filter(|r| permitted.iter().any(|p| same_connection(p, r)))
        .cloned()
        .collect::<Vec<_>>();
    let accepted = original
        .as_ref()
        .map(|p| safe_routes(p, &requested_opened))
        .unwrap_or(requested_opened);
    // If one member of a swap failed to open, close the other members too.
    for route in &opened {
        if !accepted.iter().any(|r| same_connection(r, route)) {
            if let Some(id) = route.input_id() {
                midi.stop_route(id);
            }
        }
    }
    let candidate = original
        .as_ref()
        .and_then(|p| reconciled_profile(p, &desired, &accepted));
    if let Some(updated) = candidate {
        if let Err(error) = state.profile_store.save_configuration(updated.clone()) {
            // A failed durable write must never leave migrated handles dispatching
            // against the old assignments. Healthy, unchanged routes stay open.
            for route in &accepted {
                if !before.iter().any(|r| same_connection(r, route))
                    || affected.contains(route.input_id().unwrap_or_default())
                {
                    if let Some(id) = route.input_id() {
                        midi.stop_route(id);
                    }
                }
            }
            drop(midi);
            drop(profile_guard);
            state.forget_controls(&mut dispatch, |key| affected.contains(&key.device_id));
            return Err(error.to_string());
        }
        state.publish_profile(&mut profile_guard, updated);
    }
    midi.allow_single_route_fallback = profile_guard
        .as_ref()
        .is_some_and(|p| p.allow_single_device_fallback);
    let connected_routes = midi.active_route_details();
    let failed_routes = desired
        .iter()
        .filter(|r| r.enabled)
        .filter(|r| !connected_routes.iter().any(|c| same_connection(c, r)))
        .map(|route| {
            let reason = match &apply_result {
                Ok(failures) => route.input_id().and_then(|id| failures.get(id)).cloned(),
                Err(error) => Some(error.to_string()),
            };
            MidiRouteApplyFailure {
                route: route.clone(),
                reason: reason.unwrap_or_else(|| {
                    "MIDI route unavailable or awaiting an unambiguous device group".into()
                }),
            }
        })
        .collect::<Vec<_>>();
    let complete = apply_result.is_ok() && failed_routes.is_empty();
    // A retry for a busy port must not clear state on already connected routes.
    let connections_changed = force.unwrap_or(false) || before != connected_routes;
    let snapshot = profile_guard.clone();
    drop(midi);
    drop(profile_guard);
    if !retired.is_empty() {
        state.forget_controls(&mut dispatch, |key| {
            retired.contains(key.device_id.as_str())
        });
    }
    if let Some(profile) = snapshot.as_ref().filter(|_| connections_changed) {
        state.refresh_feedback(profile, false);
    }
    run_logger::info(
        "midi_cmd",
        if complete {
            "start_routes_succeeded"
        } else {
            "start_routes_partial"
        },
        &format!(
            "requested={} connected={} failed={} periodic_feedback_routes={}",
            desired.len(),
            connected_routes.len(),
            failed_routes.len(),
            connected_routes
                .iter()
                .filter(|route| route.periodic_feedback)
                .count()
        ),
    );
    emit_midi_routes_connection_status(
        &app,
        &connected_routes,
        if connected_routes.is_empty() {
            "failed"
        } else {
            "connected"
        },
        if complete {
            "start_succeeded"
        } else {
            "start_partial"
        },
    );
    Ok(MidiRouteApplyResult {
        connected_routes,
        failed_routes,
        complete,
        profile: snapshot.map(|p| p.profile().clone()),
    })
}

#[tauri::command]
pub fn resync_midi_feedback(state: State<AppState>, input_device_id: String) -> Result<(), String> {
    state
        .midi
        .lock()
        .map_err(|_| "Lock poisoned".to_owned())?
        .request_feedback_resync(&input_device_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn stop_midi_route(
    app: AppHandle,
    state: State<AppState>,
    input_device_id: String,
) -> Result<(), String> {
    let mut dispatch = state.midi_dispatch.lock().map_err(|_| "Lock poisoned")?;
    let (output_device_id, remaining_routes) = {
        let mut midi = state.midi.lock().map_err(|_| "Lock poisoned".to_string())?;
        let output_device_id = midi.stop_route(&input_device_id);
        let remaining_routes = routes_from_pairs(midi.active_routes());
        (output_device_id, remaining_routes)
    };
    state.forget_controls(&mut dispatch, |key| key.device_id == input_device_id);
    if let Some(output_device_id) = output_device_id {
        let state = if remaining_routes.is_empty() {
            "disconnected"
        } else {
            "connected"
        };
        let reason = if remaining_routes.is_empty() {
            "stop_route_requested"
        } else {
            "route_stopped_remaining_connected"
        };
        if remaining_routes.is_empty() {
            emit_midi_connection_status(&app, &input_device_id, &output_device_id, state, reason);
        } else {
            emit_midi_routes_connection_status(&app, &remaining_routes, state, reason);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn stop_midi_device(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    run_logger::info("midi_cmd", "stop_requested", "");
    let mut dispatch = state.midi_dispatch.lock().map_err(|_| "Lock poisoned")?;
    let had_active = {
        let mut midi = state.midi.lock().map_err(|_| "Lock poisoned".to_string())?;
        let had_active = !midi.active_routes().is_empty();
        midi.stop();
        had_active
    };
    state.forget_controls(&mut dispatch, |_| true);
    if had_active {
        emit_midi_routes_connection_status(&app, &[], "disconnected", "stop_requested");
    }
    Ok(())
}

#[tauri::command]
pub fn start_midi_learn(state: State<AppState>) -> Result<u64, String> {
    run_logger::info("learn", "start_requested", "");
    Ok(state
        .midi_learning
        .lock()
        .map_err(|_| "Lock poisoned")?
        .start())
}

#[tauri::command]
pub fn cancel_midi_learn(state: State<AppState>, session_id: Option<u64>) -> Result<(), String> {
    state
        .midi_learning
        .lock()
        .map_err(|_| "Lock poisoned")?
        .cancel(session_id);
    Ok(())
}

#[tauri::command]
pub fn consume_learned_control(
    state: State<AppState>,
    session_id: Option<u64>,
) -> Result<Option<crate::model::LearnedControl>, String> {
    let mut guard = state
        .midi_learning
        .lock()
        .map_err(|_| "Lock poisoned".to_string())?;
    let next = guard.consume(session_id);
    if let Some(control) = next.as_ref() {
        run_logger::info(
            "learn",
            "control_consumed",
            &format!(
                "device_id={} channel={} controller={} msg_type={:?} control_kind={:?}",
                control.device_id,
                control.channel,
                control.controller,
                control.msg_type,
                control.control_kind
            ),
        );
    }
    Ok(next)
}
