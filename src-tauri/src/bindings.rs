use crate::model::{AuxiliaryControl, Binding, MidiEvent, MidiMode, RelativeFormat};
use std::time::{Duration, Instant};

const RELATIVE_STEP: f32 = 0.02;
const ABSOLUTE_CC_JITTER_STEP: i16 = 1;
const ABSOLUTE_CC_MOTION_WINDOW: Duration = Duration::from_millis(120);

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct BindingKey {
    pub device_id: String,
    pub channel: u8,
    pub controller: u8,
    pub msg_type: crate::model::MidiMessageType,
}

#[derive(Debug, Clone, Default)]
pub struct BindingState {
    pub last_value: f32,
    last_update: Option<Instant>,
    last_absolute_input: Option<u8>,
    absolute_input_direction: i8,
    relative_auto_format: RelativeFormat,
    relative_seen_midpoint: bool,
}

impl BindingState {
    pub fn user_active(&self, is_note: bool) -> bool {
        if is_note {
            self.last_value > 0.0
        } else {
            self.last_update
                .is_some_and(|last| last.elapsed() < Duration::from_millis(500))
        }
    }
}

impl BindingKey {
    pub fn from_aux(mapping: &AuxiliaryControl) -> Self {
        Self {
            device_id: mapping.device_id.clone(),
            channel: mapping.channel,
            controller: mapping.controller,
            msg_type: mapping.msg_type.clone(),
        }
    }

    pub fn from_event(event: &MidiEvent) -> Self {
        Self {
            device_id: event.device_id.clone(),
            channel: event.channel,
            controller: event.controller,
            msg_type: event.msg_type.clone(),
        }
    }

    pub fn from_binding(binding: &Binding) -> Self {
        Self {
            device_id: binding.device_id.clone(),
            channel: binding.control.channel,
            controller: binding.control.controller,
            msg_type: binding.control.msg_type.clone(),
        }
    }
}

pub fn apply_midi_event(
    binding: &Binding,
    event: &MidiEvent,
    state: &mut BindingState,
) -> Option<f32> {
    let now = Instant::now();
    // A seeded relative value is not a physical input. Only accepted messages
    // start debounce, and a short tap must still be able to turn its light off.
    let elapsed = state.last_update.map(|last| now.duration_since(last));
    let release = binding.is_button_binding() && event.value == 0 && state.last_value > 0.0;
    if !release && elapsed.is_some_and(|age| age < Duration::from_millis(binding.debounce_ms)) {
        return None;
    }

    let next_value = match binding.mode {
        MidiMode::Absolute => absolute_value(binding, event)?,
        MidiMode::Relative => {
            let delta = relative_delta(binding, event.value, state)?;
            (state.last_value + (delta as f32 * RELATIVE_STEP)).clamp(0.0, 1.0)
        }
    };

    if should_suppress_absolute_cc_jitter(binding, event, state, elapsed) {
        return None;
    }

    let first_position = elapsed.is_none() && binding.mode == MidiMode::Absolute;
    if !first_position && !release {
        let delta = (next_value - state.last_value).abs();
        if (delta <= f32::EPSILON && !binding.is_button_binding()) || delta < binding.deadzone {
            return None;
        }
    }

    state.last_value = next_value;
    state.last_update = Some(now);
    Some(next_value)
}

fn should_suppress_absolute_cc_jitter(
    binding: &Binding,
    event: &MidiEvent,
    state: &mut BindingState,
    elapsed: Option<Duration>,
) -> bool {
    if binding.deadzone > 0.0
        || binding.mode != MidiMode::Absolute
        || event.msg_type != crate::model::MidiMessageType::ControlChange
        || event.value_14.is_some()
        || binding.is_button_binding()
    {
        state.last_absolute_input = None;
        state.absolute_input_direction = 0;
        return false;
    }

    let input = event.value;
    let Some(previous) = state.last_absolute_input else {
        state.last_absolute_input = Some(input);
        state.absolute_input_direction = 0;
        return false;
    };

    let delta = i16::from(input) - i16::from(previous);
    if delta == 0 {
        if elapsed.is_none_or(|age| age >= ABSOLUTE_CC_MOTION_WINDOW) {
            state.absolute_input_direction = 0;
        }
        return true;
    }

    let direction = delta.signum() as i8;
    let adjacent = delta.abs() <= ABSOLUTE_CC_JITTER_STEP;
    let continuing_motion = adjacent
        && state.absolute_input_direction == direction
        && elapsed.is_some_and(|age| age < ABSOLUTE_CC_MOTION_WINDOW);

    if !adjacent || continuing_motion || matches!(input, 0 | 127) {
        state.last_absolute_input = Some(input);
        state.absolute_input_direction = direction;
        return false;
    }

    // A single adjacent change after the fader has settled is indistinguishable
    // from analog noise. Hold it until movement travels beyond the jitter band.
    // A return to the accepted value never touches audio or the OSD.
    state.absolute_input_direction = 0;
    true
}

fn absolute_value(binding: &Binding, event: &MidiEvent) -> Option<f32> {
    if binding.control.controller == 0xE0 {
        let value_14 = event.value_14?;
        return Some(crate::fader_curve::apply_fader_curve(
            binding,
            (value_14 as f32) / 16383.0,
        ));
    }
    Some(crate::fader_curve::apply_fader_curve(
        binding,
        (event.value as f32) / 127.0,
    ))
}

fn relative_delta(binding: &Binding, value: u8, state: &mut BindingState) -> Option<i8> {
    if binding.relative_format != RelativeFormat::Auto {
        return decode_relative_delta(&binding.relative_format, value);
    }

    // Until a discriminating byte arrives, assume small positive steps.
    let format = &mut state.relative_auto_format;
    if *format == RelativeFormat::Auto {
        *format = match value {
            64 => {
                state.relative_seen_midpoint = true;
                return Some(0);
            }
            0..=62 => return Some(value as i8),
            63 => RelativeFormat::BinaryOffset,
            65..=95 if state.relative_seen_midpoint => RelativeFormat::BinaryOffset,
            65..=95 => RelativeFormat::SignMagnitude,
            96..=127 => RelativeFormat::TwosComplement,
            _ => return None,
        };
    }
    decode_relative_delta(format, value)
}

fn decode_relative_delta(format: &RelativeFormat, value: u8) -> Option<i8> {
    match format {
        RelativeFormat::Auto => None,
        RelativeFormat::TwosComplement => decode_twos_complement(value),
        RelativeFormat::BinaryOffset => decode_binary_offset(value),
        RelativeFormat::SignMagnitude => decode_sign_magnitude(value),
    }
}

fn decode_twos_complement(value: u8) -> Option<i8> {
    match value {
        0 | 64 => Some(0),
        1..=63 => Some(value as i8),
        65..=127 => Some((value as i16 - 128) as i8),
        _ => None,
    }
}

fn decode_binary_offset(value: u8) -> Option<i8> {
    match value {
        0 | 64 => Some(0),
        1..=63 => Some(-((64 - value) as i8)),
        65..=127 => Some((value - 64) as i8),
        _ => None,
    }
}

fn decode_sign_magnitude(value: u8) -> Option<i8> {
    match value {
        0 | 64 => Some(0),
        1..=63 => Some(value as i8),
        65..=127 => Some(-((value - 64) as i8)),
        _ => None,
    }
}
