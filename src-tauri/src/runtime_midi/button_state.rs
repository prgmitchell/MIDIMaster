use super::*;
use crate::model::{Binding, MidiMessageType, MuteBehavior};

/// The dispatch gate owns the history and deadlines for a control. Replacing
/// an entry cancels its previous deadline, including an immediate re-press.
#[derive(Default)]
pub(crate) struct MidiDispatch {
    input_edges: HashMap<BindingKey, bool>,
    lights: HashMap<BindingKey, (Instant, Light)>,
}

#[derive(Clone, Copy)]
enum Light {
    Held(usize),
    Release,
    Modifier(bool),
    PulseEnd,
}

impl MidiDispatch {
    pub(crate) fn forget(&mut self, remove: impl Fn(&BindingKey) -> bool) {
        self.input_edges.retain(|key, _| !remove(key));
        self.lights.retain(|key, _| !remove(key));
    }

    pub(super) fn cancel_light(&mut self, key: &BindingKey) {
        self.lights.remove(key);
    }

    pub(super) fn restore_latch(&mut self, key: &BindingKey, modifier: Option<bool>) {
        // Let the controller finish processing Note Off before restoring its LED.
        let light = modifier.map_or(Light::Release, Light::Modifier);
        self.lights.insert(
            key.clone(),
            (Instant::now() + Duration::from_millis(20), light),
        );
    }

    pub(super) fn activity(
        &mut self,
        state: &AppState,
        binding: &Binding,
        active: bool,
        context: &'static str,
    ) -> f32 {
        let value = state
            .button_light_feedback_value(binding, Some(active), None)
            .unwrap_or(if active { 1.0 } else { 0.0 });
        send_immediate_button_light_feedback(state, binding, value, context);
        if active && binding.feedback_enabled && binding.is_button_binding() {
            let key = BindingKey::from_binding(binding);
            if binding.control.msg_type == MidiMessageType::ProgramChange {
                // Program Change has no release edge, so pulse a separate indicator once.
                if binding.indicator_feedback_control().is_some() {
                    self.lights.insert(
                        key,
                        (Instant::now() + Duration::from_millis(100), Light::PulseEnd),
                    );
                }
            } else if value > 0.5 {
                self.lights.insert(
                    key,
                    (Instant::now() + Duration::from_millis(10), Light::Held(0)),
                );
            }
        }
        value
    }

    fn service_lights(
        &mut self,
        now: Instant,
        mut send: impl FnMut(&BindingKey, Light) -> bool,
    ) -> Option<Instant> {
        let mut next = None;
        self.lights.retain(|key, (due, light)| {
            if *due <= now {
                if !send(key, *light) {
                    return false;
                }
                let Light::Held(step) = light else {
                    return false;
                };
                // Retries at 10, 35 and 75 ms, then every 100 ms while held.
                let delay = [25, 40].get(*step).copied().unwrap_or(100);
                *step = (*step + 1).min(2);
                *due = now + Duration::from_millis(delay);
            }
            next = Some(next.map_or(*due, |at: Instant| at.min(*due)));
            true
        });
        next
    }

    pub(crate) fn refresh_lights(&mut self, state: &AppState) -> Option<Instant> {
        if self.lights.is_empty() {
            return None;
        }
        let profile = state.active_snapshot().ok().flatten()?;
        self.service_lights(Instant::now(), |key, light| {
            let cached = || state.feedback_values.lock().ok()?.get(key).copied();
            if let Light::Modifier(muted) = light {
                let value = cached().unwrap_or(if muted { 1.0 } else { 0.0 });
                feedback::send_feedback_to_control(
                    state,
                    key,
                    FeedbackSendOptions {
                        value,
                        silent: false,
                        force_hardware_feedback: true,
                        context: "modifier_release",
                    },
                );
                return false;
            }
            let Some(binding) = profile.find_binding(key, false) else {
                return false;
            };
            let value = match light {
                Light::Held(_)
                    if state.activity_button_light_input_active(key)
                        && state.binding_has_available_target(binding) =>
                {
                    1.0
                }
                Light::Release => cached().unwrap_or(0.0),
                Light::PulseEnd => {
                    if let Ok(mut states) = state.binding_state.lock() {
                        if let Some(input) = states.get_mut(key) {
                            input.last_value = 0.0;
                        }
                    }
                    state
                        .button_light_feedback_value(binding, Some(false), None)
                        .unwrap_or(0.0)
                }
                _ => return false,
            };
            send_immediate_button_light_feedback(state, binding, value, "button_retry");
            true
        })
    }

    pub(super) fn toggle(
        &mut self,
        key: &BindingKey,
        behavior: &MuteBehavior,
        active: bool,
        current: bool,
    ) -> Option<bool> {
        let changed = match behavior {
            MuteBehavior::ToggleOnPress => active,
            MuteBehavior::SetFromValue => {
                self.input_edges
                    .insert(key.clone(), active)
                    .unwrap_or(current)
                    != active
            }
        };
        changed.then_some(!current)
    }

    pub(super) fn integration_event(
        &mut self,
        key: &BindingKey,
        behavior: &MuteBehavior,
        active: bool,
    ) -> Option<&'static str> {
        if *behavior == MuteBehavior::SetFromValue
            && self
                .input_edges
                .insert(key.clone(), active)
                .unwrap_or(false)
                == active
        {
            return None;
        }
        Some(if active { "press" } else { "release" })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> BindingKey {
        BindingKey {
            device_id: "midi:1".into(),
            channel: 0,
            controller: 1,
            msg_type: MidiMessageType::Note,
        }
    }

    #[test]
    fn a_repress_replaces_the_pending_retry_and_release_stops_it() {
        let mut dispatch = MidiDispatch::default();
        let at = Instant::now();
        let ms = |n| at + Duration::from_millis(n);
        dispatch.lights.insert(key(), (ms(10), Light::Held(0)));
        assert_eq!(dispatch.service_lights(ms(10), |_, _| true), Some(ms(35)));
        dispatch.cancel_light(&key());
        dispatch.lights.insert(key(), (ms(40), Light::Held(0)));
        assert_eq!(
            dispatch.service_lights(ms(35), |_, _| panic!("stale retry")),
            Some(ms(40))
        );
        for (due, next) in [(40, 65), (65, 105), (105, 205), (205, 305)] {
            assert_eq!(
                dispatch.service_lights(ms(due), |_, _| true),
                Some(ms(next))
            );
        }
        dispatch.cancel_light(&key());
        assert_eq!(
            dispatch.service_lights(ms(305), |_, _| panic!("released")),
            None
        );
    }

    #[test]
    fn profile_change_forgets_latch_and_input_edges() {
        let mut dispatch = MidiDispatch::default();
        let behavior = MuteBehavior::SetFromValue;
        assert_eq!(dispatch.toggle(&key(), &behavior, true, false), Some(true));
        assert_eq!(dispatch.toggle(&key(), &behavior, true, false), None);
        dispatch.restore_latch(&key(), None);
        dispatch.forget(|_| true);
        assert!(dispatch.lights.is_empty());
        assert_eq!(dispatch.toggle(&key(), &behavior, true, false), Some(true));
    }
}
