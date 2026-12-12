use crate::bindings::BindingKey;
use crate::bindings::{apply_midi_event, BindingState};
use crate::midi_event_queue::MidiEventQueue;
use crate::model::{Binding, BindingControlKind, MidiEvent, MidiMessageType};
use crate::model::{FaderModifierKind, MidiMode, Profile, RelativeFormat};
use crate::profile_snapshot::ProfileSnapshot;
use std::sync::Arc;

fn fader() -> Binding {
    serde_json::from_value(serde_json::json!({
        "id": "volume", "device_id": "midi:1",
        "control": {"channel": 0, "controller": 1},
        "targets": ["Master"], "mode": "Absolute", "debounce_ms": 0, "deadzone": 0
    }))
    .unwrap()
}

fn cc(value: u8) -> MidiEvent {
    MidiEvent {
        device_id: "midi:1".into(),
        channel: 0,
        controller: 1,
        value,
        value_14: None,
        msg_type: MidiMessageType::ControlChange,
    }
}

#[test]
fn plugin_events_and_button_lights_agree_on_action_kind() {
    let examples = include_str!("../../tests/fixtures/integration-buttons.json");
    let examples: Vec<(crate::model::BindingTarget, String)> =
        serde_json::from_str(examples).unwrap();
    let mut binding = fader();
    binding.control_kind = BindingControlKind::Button;
    for (target, expected) in examples {
        assert_eq!(
            serde_json::json!(target.integration_button_kind()),
            expected
        );
        binding.targets = vec![target];
        assert_eq!(
            binding.uses_stateful_toggle_feedback(),
            expected == "stateful"
        );
    }
}

#[test]
fn first_zero_reaches_audio_but_repeats_do_not() {
    let binding = fader();
    let mut state = BindingState::default();
    assert_eq!(apply_midi_event(&binding, &cc(0), &mut state), Some(0.0));
    assert_eq!(apply_midi_event(&binding, &cc(0), &mut state), None);
}

#[test]
fn debounce_accepts_first_press_and_does_not_swallow_release() {
    let mut binding = fader();
    binding.control_kind = BindingControlKind::Button;
    binding.debounce_ms = 1000;
    let mut state = BindingState::default();
    assert_eq!(apply_midi_event(&binding, &cc(127), &mut state), Some(1.0));
    assert_eq!(apply_midi_event(&binding, &cc(127), &mut state), None);
    assert_eq!(apply_midi_event(&binding, &cc(0), &mut state), Some(0.0));
}

#[test]
fn adjacent_endpoint_is_reachable_even_after_settling() {
    let binding = fader();
    let mut state = BindingState::default();
    assert!(apply_midi_event(&binding, &cc(1), &mut state).is_some());
    assert_eq!(apply_midi_event(&binding, &cc(0), &mut state), Some(0.0));
    assert_eq!(apply_midi_event(&binding, &cc(1), &mut state), None);
}

fn profile(bindings: Vec<Binding>) -> Arc<ProfileSnapshot> {
    let mut profile: Profile =
        serde_json::from_value(serde_json::json!({"name":"test","bindings":[]})).unwrap();
    profile.bindings = bindings;
    Arc::new(ProfileSnapshot::new(profile))
}

#[test]
fn ordered_encoder_deltas_survive_absolute_traffic_and_single_port_fallback() {
    let mut encoder = fader();
    encoder.mode = MidiMode::Relative;
    let mut position = fader();
    position.id = "absolute".into();
    position.control.controller = 2;
    let snapshot = profile(vec![encoder, position]);
    let mut queue = MidiEventQueue::default();
    queue.set_profile(Some(snapshot.clone()));
    for (controller, value) in [(1, 1), (2, 42), (1, 1), (2, 49), (1, 127), (1, 127)] {
        queue.enqueue(MidiEvent {
            controller,
            device_id: "midi:7".into(),
            ..cc(value)
        });
    }
    let events = queue.drain();
    assert_eq!(
        events.iter().map(|e| e.value).collect::<Vec<_>>(),
        [1, 1, 49, 127, 127]
    );
    assert_eq!(queue.take_stats().coalesced, 1);
    let mut state = BindingState::default();
    state.last_value = 0.5;
    for event in events.iter().filter(|e| e.controller == 1) {
        assert!(
            apply_midi_event(snapshot.binding_by_id("volume").unwrap(), event, &mut state)
                .is_some()
        );
    }
    assert!((state.last_value - 0.5).abs() < 0.00001);
}

#[test]
fn modifiers_and_nonstandard_button_velocities_preserve_each_edge() {
    let mut binding = fader();
    binding.control_kind = BindingControlKind::Button;
    binding.mute_control = Some(
        serde_json::from_value(serde_json::json!({
            "device_id": "midi:1", "channel": 0, "controller": 2
        }))
        .unwrap(),
    );
    let snapshot = profile(vec![binding]);
    let mut queue = MidiEventQueue::default();
    queue.set_profile(Some(snapshot.clone()));
    for controller in [1, 2] {
        for value in [64, 0, 64] {
            queue.enqueue(MidiEvent {
                controller,
                ..cc(value)
            });
        }
    }
    let events = queue.drain();
    assert_eq!(
        events.iter().map(|e| e.value).collect::<Vec<_>>(),
        [64, 0, 64, 64, 0, 64]
    );
    let key = BindingKey::from_event(&events[3]);
    assert_eq!(
        snapshot.find_modifier(&key).unwrap().1,
        FaderModifierKind::Mute
    );
}

#[test]
fn retiring_one_input_keeps_the_other_device_in_order() {
    let mut queue = MidiEventQueue::default();
    for value in [127, 41, 0] {
        queue.enqueue(cc(value));
        queue.enqueue(MidiEvent {
            device_id: "midi:2".into(),
            ..cc(value)
        });
    }
    queue.discard(|key| key.device_id == "midi:1");
    let events = queue.drain();
    assert!(events.iter().all(|e| e.device_id == "midi:2"));
    assert_eq!(
        events.iter().map(|e| e.value).collect::<Vec<_>>(),
        [127, 41, 0]
    );
}

#[test]
fn automatic_relative_detection_preserves_all_three_encodings() {
    let mut binding = fader();
    binding.mode = MidiMode::Relative;
    for (format, values) in [
        (RelativeFormat::TwosComplement, [1, 127, 1]),
        (RelativeFormat::SignMagnitude, [1, 65, 1]),
        (RelativeFormat::BinaryOffset, [64, 63, 65]),
    ] {
        let mut automatic = BindingState::default();
        automatic.last_value = 0.5;
        let mut explicit = automatic.clone();
        for value in values {
            binding.relative_format = RelativeFormat::Auto;
            let actual = apply_midi_event(&binding, &cc(value), &mut automatic);
            binding.relative_format = format.clone();
            assert_eq!(
                actual,
                apply_midi_event(&binding, &cc(value), &mut explicit)
            );
        }
    }
}

#[test]
fn reconnect_migrates_controls_only_after_a_port_opens_and_skips_unchanged_retries() {
    use crate::midi_reconciliation::{reconciled_profile, safe_routes};
    use crate::model::MidiDeviceRoute;
    let route = |port: &str| MidiDeviceRoute {
        input_device_id: Some(port.into()),
        output_device_id: Some("midi:out".into()),
        input_device_name: Some("Desk".into()),
        ..Default::default()
    };
    let initial = [route("midi:1")];
    let moved = [route("midi:2")];
    let mut binding = fader();
    binding.mute_control = Some(
        serde_json::from_value(serde_json::json!({
            "device_id": "midi:1", "channel": 0, "controller": 2
        }))
        .unwrap(),
    );
    let original = profile(vec![binding]);
    let saved = reconciled_profile(&original, &initial, &initial).unwrap();
    assert!(reconciled_profile(&saved, &moved, &[]).is_none());
    let accepted = safe_routes(&saved, &moved);
    let next = reconciled_profile(&saved, &moved, &accepted).unwrap();
    assert_eq!(next.bindings[0].device_id, "midi:2");
    assert_eq!(
        next.bindings[0].mute_control.as_ref().unwrap().device_id,
        "midi:2"
    );
    assert!(reconciled_profile(&next, &moved, &accepted).is_none());

    let mut periodic = moved.clone();
    periodic[0].periodic_feedback = true;
    assert!(
        reconciled_profile(&next, &periodic, &accepted)
            .unwrap()
            .midi_device_preference
            .routes[0]
            .periodic_feedback
    );
}

#[test]
fn multi_device_profiles_never_guess_a_control_from_another_port() {
    let mut second = fader();
    second.device_id = "midi:2".into();
    second.id = "other".into();
    second.control.controller = 2;
    let snapshot = profile(vec![fader(), second]);
    let mut key = BindingKey::from_event(&cc(1));
    key.device_id = "midi:2".into();
    assert!(snapshot.find_binding(&key, true).is_none());
    key.controller = 2;
    assert_eq!(snapshot.find_binding(&key, true).unwrap().id, "other");
}
