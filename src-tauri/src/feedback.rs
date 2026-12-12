mod sync;
use crate::bindings::BindingKey;
use crate::model::{self, Binding};
use crate::run_logger;
use crate::AppState;
use std::collections::HashSet;
pub(crate) use sync::MuteHistory;

/// Acquire locks in route-reconciliation order. A late poll for a previous
/// profile must never repopulate the hardware state after the profile changes.
pub(crate) fn midi_for_profile<'a>(
    state: &'a AppState,
    expected: Option<&std::sync::Arc<crate::profile_snapshot::ProfileSnapshot>>,
) -> Option<std::sync::MutexGuard<'a, crate::midi::MidiManager>> {
    let active = state.active_profile.lock().ok()?;
    match (active.as_ref(), expected) {
        (Some(a), Some(b)) if std::sync::Arc::ptr_eq(a, b) => state.midi.lock().ok(),
        (None, None) => state.midi.lock().ok(),
        _ => None,
    }
}

pub struct FeedbackSendOptions<'a> {
    pub value: f32,
    pub silent: bool,
    pub force_hardware_feedback: bool,
    pub context: &'a str,
}

pub fn binding_user_active(state: &AppState, key: &BindingKey) -> bool {
    let is_note = matches!(key.msg_type, model::MidiMessageType::Note);
    state.binding_state.lock().is_ok_and(|states| {
        states
            .get(key)
            .is_some_and(|binding| binding.user_active(is_note))
    })
}

pub fn update_feedback_cache_if_changed(state: &AppState, key: &BindingKey, value: f32) -> bool {
    if let Ok(mut feedback) = state.feedback_values.lock() {
        if let Some(current) = feedback.get(key) {
            if (current - value).abs() < 0.005 {
                return false;
            }
        }
        feedback.insert(key.clone(), value);
        return true;
    }
    true
}

pub fn set_feedback_cache_value(state: &AppState, key: &BindingKey, value: f32) {
    if let Ok(mut feedback) = state.feedback_values.lock() {
        feedback.insert(key.clone(), value);
    }
}

pub fn button_light_feedback_control_key(binding: &Binding) -> BindingKey {
    binding
        .indicator_feedback_control()
        .map(BindingKey::from_aux)
        .unwrap_or_else(|| BindingKey::from_binding(binding))
}

pub fn binding_feedback_control_key(binding: &Binding) -> BindingKey {
    if binding.is_button_binding() {
        return button_light_feedback_control_key(binding);
    }

    binding
        .custom_feedback_output_control()
        .map(BindingKey::from_aux)
        .unwrap_or_else(|| BindingKey::from_binding(binding))
}

pub fn assign_buttons_feedback(binding: &Binding) -> Vec<(BindingKey, f32)> {
    let has_real_targets = binding
        .normalized_targets_ref()
        .iter()
        .any(|target| !matches!(target, model::BindingTarget::Unset));
    binding
        .modifier_controls()
        .filter(|(kind, _, _)| *kind == model::FaderModifierKind::Assign)
        .filter_map(|(_, control, _)| {
            if matches!(control.msg_type, model::MidiMessageType::ProgramChange) {
                return None;
            }
            let output = BindingKey::from_aux(control);
            let conflicts = BindingKey::from_binding(binding) == output
                || binding.modifier_controls().any(|(kind, candidate, _)| {
                    matches!(
                        kind,
                        model::FaderModifierKind::Mute | model::FaderModifierKind::Solo
                    ) && BindingKey::from_aux(candidate) == output
                })
                || binding
                    .indicator_control
                    .as_ref()
                    .is_some_and(|candidate| BindingKey::from_aux(candidate) == output);
            (!conflicts).then_some((output, if has_real_targets { 1.0 } else { 0.0 }))
        })
        .collect()
}

pub fn send_assign_button_feedback(
    state: &AppState,
    binding: &Binding,
    force_hardware_feedback: bool,
    context: &str,
) {
    for (control, value) in assign_buttons_feedback(binding) {
        send_feedback_to_control(
            state,
            &control,
            FeedbackSendOptions {
                value,
                silent: false,
                force_hardware_feedback,
                context,
            },
        );
    }
}

fn assign_feedback_outputs(bindings: &[Binding]) -> HashSet<BindingKey> {
    bindings
        .iter()
        .flat_map(|binding| {
            assign_buttons_feedback(binding)
                .into_iter()
                .map(|(control, _)| control)
                .chain(
                    binding
                        .modifier_controls()
                        .filter(|(kind, control, _)| {
                            matches!(
                                *kind,
                                model::FaderModifierKind::Mute | model::FaderModifierKind::Solo
                            ) && control.msg_type != model::MidiMessageType::ProgramChange
                        })
                        .map(|(_, control, _)| BindingKey::from_aux(control)),
                )
        })
        .collect()
}

fn stale_assign_feedback_outputs(
    previous_bindings: &[Binding],
    current_bindings: &[Binding],
) -> HashSet<BindingKey> {
    let mut current_outputs = assign_feedback_outputs(current_bindings);
    for binding in current_bindings {
        if binding.feedback_enabled {
            current_outputs.insert(binding_feedback_control_key(binding));
        }
        for (_, control, _) in binding.modifier_controls() {
            current_outputs.insert(BindingKey::from_aux(control));
        }
        if binding.feedback_enabled {
            if let Some(control) = binding.indicator_control.as_ref() {
                current_outputs.insert(BindingKey::from_aux(control));
            }
        }
    }
    assign_feedback_outputs(previous_bindings)
        .into_iter()
        .filter(|control| !current_outputs.contains(control))
        .collect()
}

pub fn reconcile_assign_feedback_outputs(
    state: &AppState,
    previous_bindings: &[Binding],
    current_bindings: &[Binding],
) {
    for control in stale_assign_feedback_outputs(previous_bindings, current_bindings) {
        if let Ok(mut feedback_values) = state.feedback_values.lock() {
            feedback_values.remove(&control);
        }
        if let Ok(mut midi) = state.midi.lock() {
            let _ = midi.send_feedback(&control, 0.0);
        }
    }
}

pub fn send_feedback_to_control(
    state: &AppState,
    control: &BindingKey,
    options: FeedbackSendOptions<'_>,
) {
    send_feedback(state, control, control, Output::Control, options);
}

pub fn send_button_light_feedback_to_binding(
    state: &AppState,
    binding: &Binding,
    options: FeedbackSendOptions<'_>,
) {
    if binding.feedback_enabled {
        send_feedback(
            state,
            &BindingKey::from_binding(binding),
            &button_light_feedback_control_key(binding),
            Output::ButtonLight,
            options,
        );
    }
}

pub fn send_feedback_to_binding(
    state: &AppState,
    binding: &Binding,
    options: FeedbackSendOptions<'_>,
) {
    if binding.is_button_binding() {
        return send_button_light_feedback_to_binding(state, binding, options);
    }
    let logical = BindingKey::from_binding(binding);
    if !binding.has_value_feedback() {
        if binding.has_any_led_feedback() {
            set_feedback_cache_value(state, &logical, options.value);
        }
        return;
    }
    send_feedback(
        state,
        &logical,
        &binding_feedback_control_key(binding),
        Output::Fader(binding),
        options,
    );
}

enum Output<'a> {
    Control,
    ButtonLight,
    Fader(&'a Binding),
}

// Check activity on the input, but deduplicate writes at the hardware address.
// Non-silent changes still update the cache while the user moves a control.
fn send_feedback(
    state: &AppState,
    logical: &BindingKey,
    hardware: &BindingKey,
    output: Output<'_>,
    options: FeedbackSendOptions<'_>,
) {
    let FeedbackSendOptions {
        value,
        silent,
        force_hardware_feedback: force,
        context,
    } = options;
    let active = binding_user_active(state, logical);
    let light = matches!(output, Output::ButtonLight);
    if active && silent && !force {
        let event = if light {
            "button_light_silent_ignored_user_active"
        } else {
            "silent_ignored_user_active"
        };
        run_logger::debug(
            "feedback",
            event,
            &format!("context={context} key={logical:?}"),
        );
        return;
    }
    if logical != hardware {
        set_feedback_cache_value(state, logical, value);
    }
    if !update_feedback_cache_if_changed(state, hardware, value) && !force {
        let event = if light {
            "button_light_skipped_unchanged"
        } else {
            "skipped_unchanged"
        };
        let details = match output {
            Output::Control => format!("context={context} key={logical:?} value={value}"),
            _ => format!(
                "context={context} logical_key={logical:?} output_key={hardware:?} value={value}"
            ),
        };
        run_logger::debug("feedback", event, &details);
        return;
    }
    if active && !force {
        return;
    }
    if let Ok(mut midi) = state.midi.lock() {
        midi.with_forced_feedback(force, |midi| match output {
            Output::Fader(binding) => {
                let _ = midi.send_binding_feedback(binding, value);
            }
            Output::Control | Output::ButtonLight => {
                let _ = midi.send_feedback(hardware, value);
                if light && logical != hardware {
                    let _ = midi.send_feedback(logical, 0.0);
                }
            }
        });
    }
}

pub fn targets_overlap(a: &Binding, b: &Binding) -> bool {
    let a_targets = a.normalized_targets_ref();
    let b_targets = b.normalized_targets_ref();
    a_targets
        .iter()
        .any(|target| b_targets.iter().any(|other| other == target))
}
