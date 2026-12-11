use super::*;

#[tauri::command]
pub fn update_midi_feedback(
    state: tauri::State<'_, AppState>,
    target: model::BindingTarget,
    value: f32,
    binding_id: Option<String>,
    action: Option<model::BindingAction>,
) -> Result<(), String> {
    let state = state.inner();
    // Retain the immutable snapshot, then release the profile lock before MIDI I/O.
    let Some(profile) = state.active_snapshot()? else {
        return Ok(());
    };
    let matched_bindings = profile.bindings.iter().filter(|binding| {
        if let Some(id) = &binding_id {
            return binding.id == *id;
        }
        action.as_ref().is_none_or(|act| binding.action == *act)
            && binding.normalized_targets_ref().contains(&target)
    });

    for binding in matched_bindings {
        let key = BindingKey::from_binding(binding);
        let state_active = if binding.uses_stateful_toggle_feedback() {
            Some(value > 0.5)
        } else {
            None
        };
        let button_light_value = state.button_light_feedback_value(binding, None, state_active);
        let feedback_value = button_light_value.unwrap_or(value);

        let is_note = matches!(binding.control.msg_type, model::MidiMessageType::Note);
        if feedback::binding_user_active(state, &key) {
            run_logger::debug(
                "bindings_cmd",
                "feedback_skipped_user_active",
                &format!("binding_id={} is_note={}", binding.id, is_note),
            );
            continue;
        }

        feedback::send_feedback_to_binding(
            state,
            binding,
            FeedbackSendOptions {
                value: feedback_value,
                silent: false,
                force_hardware_feedback: false,
                context: &format!("target_feedback:{}", binding.id),
            },
        );
        run_logger::debug(
            "bindings_cmd",
            if binding.is_button_binding() {
                "button_light_feedback_sent"
            } else {
                "feedback_sent"
            },
            &format!("binding_id={} value={}", binding.id, feedback_value),
        );
    }

    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn set_binding_feedback(
    app: AppHandle,
    state: &AppState,
    binding_id: String,
    value: f32,
    action: Option<model::BindingAction>,
    silent: Option<bool>,
    input_value: Option<f32>,
    force_hardware_feedback: Option<bool>,
) -> Result<(), String> {
    // A feedback burst can touch many bindings. Share their published snapshot
    // instead of copying every binding (including macros and target metadata).
    let Some(profile) = state.active_snapshot()? else {
        return Ok(());
    };
    let profile_bindings = &profile.bindings;

    let binding = match profile_bindings.iter().find(|b| b.id == binding_id) {
        Some(b) => b,
        None => return Ok(()),
    };
    let primary_target = binding.primary_target_ref();
    let effective_action = action.unwrap_or_else(|| binding.action.clone());
    let action_matches_binding = effective_action == binding.action;
    let input_active = input_value.map(|value| value > 0.0);
    let state_active = if binding.uses_stateful_toggle_feedback()
        || matches!(
            effective_action,
            model::BindingAction::ToggleMute | model::BindingAction::ToggleEffect
        ) {
        Some(value > 0.5)
    } else {
        None
    };
    let button_light_value = state.button_light_feedback_value(binding, input_active, state_active);
    let feedback_value = button_light_value.unwrap_or(value);
    if state_active.is_some() {
        state.set_binding_action_value(&BindingKey::from_binding(binding), value);
    }
    if matches!(effective_action, model::BindingAction::Volume) {
        state.sync_relative_volume_binding_state(binding, value);
    }

    let silent = silent.unwrap_or(false);
    let force_hardware_feedback = force_hardware_feedback.unwrap_or(false);
    if action_matches_binding {
        send_resolved_binding_feedback(
            state,
            binding,
            feedback_value,
            silent,
            force_hardware_feedback,
            &format!("primary:{}", binding.id),
        );
    } else {
        run_logger::debug(
            "bindings_cmd",
            "set_feedback_action_mismatch",
            &format!(
                "binding_id={} binding_action={:?} requested_action={:?}",
                binding.id, binding.action, effective_action
            ),
        );
    }

    let mute = match effective_action {
        model::BindingAction::ToggleMute => true,
        model::BindingAction::Volume => false,
        _ => return Ok(()),
    };

    // A mute modifier can belong to a fader. Visit it before filtering by action.
    // Keep profile order and send at most one update per hardware address.
    let mut emitted = HashSet::new();
    if action_matches_binding && binding.feedback_enabled {
        emitted.insert(feedback::binding_feedback_control_key(binding));
    }
    for candidate in profile_bindings {
        if !mute && candidate.action != effective_action {
            continue;
        }
        if !feedback::targets_overlap(candidate, binding) {
            continue;
        }
        if mute {
            for (kind, control, _) in candidate.modifier_controls() {
                if kind != model::FaderModifierKind::Mute {
                    continue;
                }
                let key = BindingKey::from_aux(control);
                if emitted.insert(key.clone()) {
                    feedback::send_feedback_to_control(
                        state,
                        &key,
                        FeedbackSendOptions {
                            value,
                            silent,
                            force_hardware_feedback,
                            context: &format!("mute_aux:{}", candidate.id),
                        },
                    );
                }
            }
            if candidate.action != effective_action {
                continue;
            }
        }

        let (light, context) = if mute {
            state.set_binding_action_value(&BindingKey::from_binding(candidate), value);
            (
                state.button_light_feedback_value(candidate, None, Some(value > 0.5)),
                "toggle_binding",
            )
        } else {
            state.sync_relative_volume_binding_state(candidate, value);
            (
                state.button_light_feedback_value(candidate, input_active, None),
                "volume_binding",
            )
        };
        if candidate.feedback_enabled
            && emitted.insert(feedback::binding_feedback_control_key(candidate))
        {
            send_resolved_binding_feedback(
                state,
                candidate,
                light.unwrap_or(value),
                silent,
                force_hardware_feedback,
                &format!("{}:{}", context, candidate.id),
            );
        }
    }

    // Emit UI/OSD updates.
    let settings_enabled = state
        .osd_settings
        .lock()
        .map(|settings| settings.enabled)
        .unwrap_or(true);

    let focus_session = if matches!(primary_target, model::BindingTarget::Focus) {
        state.audio.focused_session().ok().flatten()
    } else {
        None
    };
    let mut data = serde_json::json!({
        "target": primary_target,
        "focus_session": focus_session,
        "silent": silent,
    });
    let event = if mute {
        data["muted"] = (value > 0.5).into();
        data["action"] = "toggle_mute".into();
        "mute_update"
    } else {
        data["volume"] = value.into();
        "volume_update"
    };
    let mut payload = crate::binding_events::binding_event_payload(binding, primary_target, data);
    if !mute {
        binding_actions::add_momentary_integration_input_value(
            &mut payload,
            binding,
            &effective_action,
            input_value,
        );
    }
    let _ = app.emit(event, &payload);
    if settings_enabled {
        crate::AppState::emit_osd_update(&app, state, &payload, silent);
    }

    Ok(())
}

#[tauri::command]
pub fn set_integration_connection_state(
    state: tauri::State<'_, AppState>,
    integration_id: String,
    connected: bool,
) -> Result<(), String> {
    let state = state.inner();
    let integration_id = integration_id.trim();
    if integration_id.is_empty() {
        return Err("Integration ID is required".to_string());
    }
    if !state.set_integration_connection_state(integration_id, connected) {
        return Ok(());
    }
    let profile = state.active_snapshot()?;
    if let Some(profile) = profile {
        state.sync_feedback_values(&profile);
        state.send_idle_button_light_feedback_values(&profile);
    }
    Ok(())
}
