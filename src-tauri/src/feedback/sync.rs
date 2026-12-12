use crate::audio::target_state::{target_snapshot, TargetSnapshot};
use crate::bindings::BindingKey;
use crate::model::{BindingAction, FaderModifierKind, SessionInfo};
use crate::profile_snapshot::ProfileSnapshot;
use crate::{feedback, AppState};
use std::time::{Duration, Instant};

#[derive(Default)]
pub(crate) struct MuteHistory {
    last: Option<bool>,
    hold_until: Option<Instant>,
}

impl MuteHistory {
    // Some devices briefly report a different volume while changing mute.
    // Keep the motor still without freezing the logical value of an encoder.
    fn hold_volume(&mut self, muted: bool, now: Instant) -> bool {
        if self.last.replace(muted).is_some_and(|old| old != muted) {
            self.hold_until = Some(now + Duration::from_millis(700));
        }
        self.hold_until.is_some_and(|until| now < until)
    }
}

impl AppState {
    pub(crate) fn sync_feedback_values(&self, profile: &ProfileSnapshot) -> Option<SessionInfo> {
        let needs = &profile.feedback_needs;
        let sessions = if needs.sessions {
            // An unavailable session has no sample. Device levels and button
            // feedback can still be refreshed independently.
            self.audio.list_session_states().unwrap_or_default()
        } else {
            Vec::new()
        };
        let focused_session = if needs.focused_session {
            self.audio.focused_session_state().ok().flatten()
        } else {
            None
        };
        let playback_devices = if needs.playback_devices {
            self.audio.list_playback_devices().unwrap_or_default()
        } else {
            Vec::new()
        };
        let recording_devices = if needs.recording_devices {
            self.audio.list_recording_devices().unwrap_or_default()
        } else {
            Vec::new()
        };
        crate::profile_target_state::observe_audio(
            self,
            profile,
            &sessions,
            focused_session.as_ref(),
            &playback_devices,
            &recording_devices,
        );

        // Enumeration runs outside the lock. Never publish a late poll over a
        // replacement profile, even if it uses the same MIDI addresses.
        let active = self.active_profile.lock().ok()?;
        if !std::ptr::eq(active.as_deref()?, profile) {
            return None;
        }
        let mut feedback = self.feedback_values.lock().ok()?;
        let mut history = self.mute_history.lock().ok()?;
        let now = Instant::now();
        // Clear disabled outputs before rebuilding enabled feedback so a disabled
        // custom destination cannot erase a later binding that shares the address.
        for binding in &profile.bindings {
            if binding.has_value_feedback() || binding.has_any_led_feedback() {
                continue;
            }
            let key = BindingKey::from_binding(binding);
            let output_key = feedback::binding_feedback_control_key(binding);
            feedback.remove(&key);
            feedback.remove(&output_key);
        }

        for binding in &profile.bindings {
            let key = BindingKey::from_binding(binding);
            for (assign_control, value) in feedback::assign_buttons_feedback(binding) {
                feedback.insert(assign_control, value);
            }
            let enabled = binding.has_value_feedback() || binding.has_any_led_feedback();
            // A fader can have LEDs or additional outputs while its primary
            // output is disabled. That address may belong to another control.
            let output = binding
                .feedback_enabled
                .then(|| feedback::binding_feedback_control_key(binding))
                .filter(|address| address != &key);
            if !self.binding_has_available_target(binding) {
                if enabled {
                    for address in std::iter::once(key).chain(output) {
                        if binding.is_button_binding() {
                            feedback.insert(address, 0.0);
                        } else {
                            feedback.remove(&address);
                        }
                    }
                }
                continue;
            }

            // Input state and mute modifiers are independent of motor/LED output.
            let snapshot = if matches!(
                binding.action,
                BindingAction::Volume | BindingAction::ToggleMute
            ) {
                target_snapshot(
                    binding.primary_target_ref(),
                    &sessions,
                    focused_session.as_ref(),
                    &playback_devices,
                    &recording_devices,
                )
            } else {
                TargetSnapshot::default()
            };
            if let Some(muted) = snapshot.muted {
                for (kind, control, _) in binding.modifier_controls() {
                    if kind != FaderModifierKind::Mute {
                        continue;
                    }
                    let address = BindingKey::from_aux(control);
                    if address != key && Some(&address) != output.as_ref() {
                        feedback.insert(address, if muted { 1.0 } else { 0.0 });
                    }
                }
            }

            let mut value = if binding.action == BindingAction::ToggleMute {
                snapshot.muted.map(|muted| if muted { 1.0 } else { 0.0 })
            } else {
                snapshot.value
            };
            if let Some(level) = value {
                self.set_binding_action_value(&key, level);
                self.sync_relative_volume_binding_state(binding, level);
            }
            if !enabled {
                continue;
            }
            if binding.action == BindingAction::Volume
                && snapshot.muted.is_some_and(|muted| {
                    history
                        .entry(key.clone())
                        .or_default()
                        .hold_volume(muted, now)
                })
            {
                value = feedback.get(&key).copied().or(value);
            }

            let light = if binding.is_button_binding() {
                let input = self.activity_button_light_input_active(&key);
                let active = if binding.uses_stateful_toggle_feedback() {
                    self.binding_action_value(&key).map(|v| v > 0.5)
                } else {
                    None
                };
                self.button_light_feedback_value(binding, Some(input), active)
            } else {
                None
            };
            if let Some(value) = light.or(value) {
                if let Some(output) = output {
                    feedback.insert(output, value);
                }
                feedback.insert(key, value);
            }
        }
        focused_session
    }

    pub(crate) fn refresh_feedback(&self, profile: &ProfileSnapshot, restore: bool) {
        self.sync_feedback_values(profile);
        if restore {
            // The first sample may have caused a saved target to be restored.
            self.sync_feedback_values(profile);
        }
        let Ok(active) = self.active_profile.lock() else {
            return;
        };
        if !active
            .as_deref()
            .is_some_and(|current| std::ptr::eq(current, profile))
        {
            return;
        }
        let lights: Vec<_> = self
            .feedback_values
            .lock()
            .map(|cache| {
                profile
                    .bindings
                    .iter()
                    .filter(|binding| binding.is_button_binding() && binding.feedback_enabled)
                    .map(|binding| {
                        (
                            binding,
                            cache
                                .get(&BindingKey::from_binding(binding))
                                .copied()
                                .unwrap_or(0.0),
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        if let Ok(mut midi) = self.midi.lock() {
            drop(active);
            for (binding, value) in lights {
                let _ = midi.send_binding_light_feedback(binding, value);
            }
        }
        for binding in &profile.bindings {
            feedback::send_assign_button_feedback(self, binding, true, "assign_idle");
        }
    }
}
