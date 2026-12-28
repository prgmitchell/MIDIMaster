use crate::model::{
    AuxiliaryControl, Binding, BindingAction, MidiEvent, MidiMessageType, MidiMode,
};

#[derive(Debug, Clone, PartialEq)]
pub(super) struct FeedbackMessage {
    // Direct feedback already carries the logical value in the physical message.
    pub(super) logical: Option<FeedbackBytes>,
    pub(super) physical: FeedbackBytes,
    pub(super) protocol: &'static str,
}

pub(super) struct BindingLightFeedbackSend {
    pub(super) device_id: String,
    pub(super) channel: u8,
    pub(super) controller: u8,
    pub(super) value: f32,
    pub(super) msg_type: MidiMessageType,
    pub(super) use_binding_protocol: bool,
}

fn primary_light_feedback_send(
    binding: &Binding,
    value: f32,
    use_binding_protocol: bool,
) -> BindingLightFeedbackSend {
    BindingLightFeedbackSend {
        device_id: binding.device_id.clone(),
        channel: binding.control.channel,
        controller: binding.control.controller,
        value,
        msg_type: binding.control.msg_type.clone(),
        use_binding_protocol,
    }
}

pub(super) fn indicator_light_feedback_send(
    indicator: &AuxiliaryControl,
    value: f32,
) -> BindingLightFeedbackSend {
    BindingLightFeedbackSend {
        device_id: indicator.device_id.clone(),
        channel: indicator.channel,
        controller: indicator.controller,
        value,
        msg_type: indicator.msg_type.clone(),
        use_binding_protocol: false,
    }
}

fn light_feedback_send_matches_primary(send: &BindingLightFeedbackSend, binding: &Binding) -> bool {
    send.device_id == binding.device_id
        && send.channel == binding.control.channel
        && send.controller == binding.control.controller
        && send.msg_type == binding.control.msg_type
}

pub(super) fn binding_light_feedback_sends(
    binding: &Binding,
    value: f32,
) -> Vec<BindingLightFeedbackSend> {
    if !binding.feedback_enabled {
        return Vec::new();
    }
    let Some(indicator) = binding.indicator_feedback_control() else {
        return vec![primary_light_feedback_send(binding, value, true)];
    };
    let indicator_send = indicator_light_feedback_send(indicator, value);
    let should_suppress_primary = !light_feedback_send_matches_primary(&indicator_send, binding);
    let mut sends = vec![indicator_send];
    if should_suppress_primary {
        sends.push(primary_light_feedback_send(binding, 0.0, false));
    }
    sends
}

pub(super) fn binding_led_feedback_send(
    binding: &Binding,
    level: f32,
    output_name: &str,
) -> Option<BindingLightFeedbackSend> {
    if !binding.has_led_feedback() {
        return None;
    }
    if !binding.led_enabled {
        // Reuse the configured Note/CC output without applying the value curve.
        return binding_feedback_position_send(binding, level);
    }
    if let Some(control) = binding.led_feedback_control() {
        if control.msg_type == MidiMessageType::ChannelPressure {
            return Some(mackie_meter_send(
                binding,
                &control.device_id,
                control.controller,
                level,
            ));
        }
        return Some(indicator_light_feedback_send(control, level));
    }
    let control = automatic_led_control(binding, output_name)?;
    if control.msg_type == MidiMessageType::ChannelPressure {
        return Some(mackie_meter_send(
            binding,
            &binding.device_id,
            control.controller,
            level,
        ));
    }
    Some(primary_light_feedback_send(binding, level, true))
}

fn mackie_meter_send(
    binding: &Binding,
    device_id: &str,
    strip: u8,
    level: f32,
) -> BindingLightFeedbackSend {
    let level = crate::audio_feedback::clamp_level(level);
    let segment = if binding.feedback_mode == crate::model::FeedbackMode::AudioReactive {
        // MCU meter divisions are dB, not a 7-bit CC scale. Zero is off, 12 is
        // 0 dBFS; 14/15 are overload commands and must never be sent as levels.
        let db = 20.0 * level.log10();
        [
            -60.0, -50.0, -40.0, -30.0, -20.0, -14.0, -10.0, -8.0, -6.0, -4.0, -2.0, 0.0,
        ]
        .iter()
        .filter(|threshold| db >= **threshold)
        .count() as u8
    } else {
        (level * 12.0).round() as u8
    };
    // MCU packs the strip and segment into the pressure byte. Convert that byte
    // to the normal transport's 0–1 range so routing/reconnect stay shared.
    BindingLightFeedbackSend {
        device_id: device_id.to_owned(),
        channel: 0,
        controller: strip,
        value: ((strip << 4) | segment) as f32 / 127.0,
        msg_type: MidiMessageType::ChannelPressure,
        use_binding_protocol: false,
    }
}

pub(super) fn automatic_led_control(
    binding: &Binding,
    output_name: &str,
) -> Option<crate::model::MidiControl> {
    let name = output_name.to_ascii_uppercase();
    // Eight strip faders use Pitch Bend channels 0–7 in MC mode. Do not infer
    // meters for the master fader, unrelated hardware, or models without them.
    if name.contains("X-TOUCH")
        && !["MINI", "COMPACT", "ONE"]
            .iter()
            .any(|model| name.contains(model))
        && !binding.is_button_binding()
        && binding.control.msg_type == MidiMessageType::PitchBend
        && binding.control.channel < 8
    {
        return Some(crate::model::MidiControl {
            channel: 0,
            controller: binding.control.channel,
            msg_type: MidiMessageType::ChannelPressure,
        });
    }
    // Generic CC does not tell us that an associated LED exists.
    let (_, ring) = xtouch_ring_feedback(binding, 0.0, &name)?;
    Some(crate::model::MidiControl {
        channel: ring.channel,
        controller: ring.controller,
        msg_type: ring.msg_type,
    })
}

pub(super) fn binding_feedback_position_send(
    binding: &Binding,
    physical_position: f32,
) -> Option<BindingLightFeedbackSend> {
    if !binding.feedback_enabled {
        return None;
    }
    if !binding.is_button_binding() {
        if let Some(output) = binding.custom_feedback_output_control() {
            return Some(indicator_light_feedback_send(output, physical_position));
        }
    }
    Some(primary_light_feedback_send(
        binding,
        physical_position,
        true,
    ))
}

#[derive(Debug, Clone, PartialEq)]
pub(super) struct FeedbackBytes {
    pub(super) messages: Vec<Vec<u8>>,
    pub(super) channel: u8,
    pub(super) controller: u8,
    pub(super) msg_type: MidiMessageType,
    pub(super) normalized_value: f32,
    pub(super) raw_midi_value: u16,
}

impl FeedbackBytes {
    // A ring mode command, when present, precedes the actual value.
    pub(super) fn value_bytes(&self) -> &[u8] {
        self.messages.last().expect("feedback includes a value")
    }
}

pub(super) fn build_feedback_message(
    channel: u8,
    controller: u8,
    value: f32,
    msg_type: &MidiMessageType,
    binding: Option<&Binding>,
    output_device_name: &str,
) -> FeedbackMessage {
    let logical = build_direct_feedback_bytes(channel, controller, value, msg_type);
    if let Some((protocol, physical)) = binding
        .and_then(|b| xtouch_ring_feedback(b, value, &output_device_name.to_ascii_uppercase()))
    {
        FeedbackMessage {
            logical: Some(logical),
            physical,
            protocol,
        }
    } else {
        FeedbackMessage {
            logical: None,
            physical: logical,
            protocol: "direct",
        }
    }
}

fn build_direct_feedback_bytes(
    channel: u8,
    controller: u8,
    value: f32,
    msg_type: &MidiMessageType,
) -> FeedbackBytes {
    let normalized_value = value.clamp(0.0, 1.0);
    let channel = channel & 0x0F;
    let raw = (normalized_value * 127.0).round() as u8;
    let (bytes, physical_controller, raw_midi_value) = match msg_type {
        MidiMessageType::Note => (
            vec![0x90 | channel, controller, raw],
            controller,
            raw as u16,
        ),
        MidiMessageType::ControlChange => (
            vec![0xB0 | channel, controller, raw],
            controller,
            raw as u16,
        ),
        MidiMessageType::PitchBend => {
            let bend = (normalized_value * 16383.0).round() as u16;
            (
                vec![
                    0xE0 | channel,
                    (bend & 0x7F) as u8,
                    ((bend >> 7) & 0x7F) as u8,
                ],
                0xE0,
                bend,
            )
        }
        MidiMessageType::ProgramChange => {
            let program = controller & 0x7F;
            (vec![0xC0 | channel, program], program, program as u16)
        }
        MidiMessageType::ChannelPressure => (vec![0xD0 | channel, raw], 0, raw as u16),
    };
    FeedbackBytes {
        messages: vec![bytes],
        channel,
        controller: physical_controller,
        msg_type: msg_type.clone(),
        normalized_value,
        raw_midi_value,
    }
}

fn xtouch_ring_feedback(
    binding: &Binding,
    value: f32,
    uppercase_name: &str,
) -> Option<(&'static str, FeedbackBytes)> {
    let control = &binding.control;
    if binding.action != BindingAction::Volume || control.msg_type != MidiMessageType::ControlChange
    {
        return None;
    }
    let mini = uppercase_name.contains("X-TOUCH MINI");
    let channel = control.channel & 0x0F;
    let status = 0xB0 | channel;
    let normalized_value = value.clamp(0.0, 1.0);
    let (protocol, controller, raw_midi_value, messages) =
        if mini && (1..=8).contains(&control.controller) && !binding.is_button_binding() {
            let id = control.controller + 8;
            let raw = xtouch_mini_standard_ring_value(normalized_value);
            (
                "xtouch_mini_standard_fan",
                id,
                raw,
                vec![
                    vec![status, control.controller, 2],
                    vec![status, id, raw as u8],
                ],
            )
        } else if binding.mode == MidiMode::Relative
            && control.channel == 0
            && (16..=23).contains(&control.controller)
            && (mini
                || uppercase_name.contains("X-TOUCH-EXT")
                || uppercase_name.contains("X-TOUCH EXTENDER"))
        {
            let id = 48 + (control.controller - 16);
            let raw = xtouch_mc_vpot_fan_value(normalized_value);
            (
                "xtouch_mc_vpot_fan",
                id,
                raw,
                vec![vec![status, id, raw as u8]],
            )
        } else {
            return None;
        };
    Some((
        protocol,
        FeedbackBytes {
            messages,
            channel,
            controller,
            msg_type: MidiMessageType::ControlChange,
            normalized_value,
            raw_midi_value,
        },
    ))
}

fn xtouch_mc_vpot_fan_value(normalized_value: f32) -> u16 {
    let value = normalized_value.clamp(0.0, 1.0);
    if value <= 0.0 {
        return 0;
    }
    0x20 | (value * 11.0).ceil().clamp(1.0, 11.0) as u16
}

fn xtouch_mini_standard_ring_value(normalized_value: f32) -> u16 {
    let value = normalized_value.clamp(0.0, 1.0);
    if value <= 0.0 {
        return 0;
    }
    (value * 13.0).ceil().clamp(1.0, 13.0) as u16
}

pub(super) fn parse_midi_message(device_id: &str, message: &[u8]) -> Option<MidiEvent> {
    use MidiMessageType::*;
    let (&status, data) = message.split_first()?;
    let (msg_type, controller, value, value_14) = match (status & 0xF0, data) {
        (0xB0, &[cc, value, ..]) => (ControlChange, cc, value, None),
        (0x90, &[note, velocity, ..]) => (Note, note, velocity, None),
        (0x80, &[note, _, ..]) => (Note, note, 0, None),
        (0xC0, &[program, ..]) => (ProgramChange, program, 127, None),
        (0xE0, &[low, high, ..]) => (
            PitchBend,
            0xE0,
            high,
            Some(((high as u16) << 7) | low as u16),
        ),
        _ => return None,
    };
    Some(MidiEvent {
        device_id: device_id.to_owned(),
        channel: status & 0x0F,
        controller,
        value,
        value_14,
        msg_type,
    })
}
