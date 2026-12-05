use crate::{model::DeviceInfo, run_logger};
use anyhow::{anyhow, Result};
use midir::{MidiIO, MidiInput, MidiInputPort, MidiOutput, MidiOutputPort};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex, OnceLock,
};

pub(super) const MIDI_PORT_PREFIX: &str = "midi:";
static INPUT_DEVICE_SIGNATURE: OnceLock<Mutex<String>> = OnceLock::new();
static OUTPUT_DEVICE_SIGNATURE: OnceLock<Mutex<String>> = OnceLock::new();
static INPUT_DEVICE_GENERATION: AtomicU64 = AtomicU64::new(0);
static OUTPUT_DEVICE_GENERATION: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone)]
pub(super) struct PreparedMidiRoute {
    pub(super) periodic_feedback: bool,
    pub(super) input_device_id: String,
    pub(super) output_device_id: String,
    pub(super) input_device_name: Option<String>,
    pub(super) output_device_name: Option<String>,
}

pub(super) fn log_inventory_if_changed(kind: &str, devices: &[DeviceInfo]) {
    let signature = devices
        .iter()
        .map(|device| format!("{}:{}", device.id, device.name))
        .collect::<Vec<_>>()
        .join("|");
    let slot = if kind == "input" {
        INPUT_DEVICE_SIGNATURE.get_or_init(|| Mutex::new(String::new()))
    } else {
        OUTPUT_DEVICE_SIGNATURE.get_or_init(|| Mutex::new(String::new()))
    };
    if let Ok(mut last) = slot.lock() {
        if *last == signature {
            return;
        }
        *last = signature;
    }
    if kind == "input" {
        INPUT_DEVICE_GENERATION.fetch_add(1, Ordering::Relaxed);
    } else {
        OUTPUT_DEVICE_GENERATION.fetch_add(1, Ordering::Relaxed);
    }
    run_logger::info(
        "midi",
        &format!("{}_inventory_changed", kind),
        &format!("port_count={}", devices.len()),
    );
    for (index, device) in devices.iter().enumerate() {
        run_logger::debug(
            "midi",
            &format!("{}_port", kind),
            &format!("index={} id={} name={}", index, device.id, device.name),
        );
    }
}

pub(super) fn clean_expected_device_name(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

pub(super) fn inventory_device_name<'a>(
    devices: &'a [DeviceInfo],
    device_id: &str,
) -> Option<&'a str> {
    devices
        .iter()
        .find(|device| device.id == device_id)
        .map(|device| device.name.as_str())
}

fn parse_midi_port_index(device_id: &str, kind: &str) -> Result<usize> {
    device_id
        .strip_prefix(MIDI_PORT_PREFIX)
        .ok_or_else(|| anyhow!("Invalid MIDI {} device id: {}", kind, device_id))?
        .parse::<usize>()
        .map_err(|err| anyhow!("Invalid MIDI {} device id {}: {}", kind, device_id, err))
}

pub(super) fn validate_expected_device_name(
    kind: &str,
    device_id: &str,
    expected_name: Option<&str>,
    actual_name: &str,
) -> Result<()> {
    let Some(expected_name) = clean_expected_device_name(expected_name) else {
        return Ok(());
    };
    if expected_name == actual_name {
        return Ok(());
    }
    log_route_device_mismatch(kind, device_id, &expected_name, Some(actual_name));
    Err(anyhow!(
        "MIDI {} device id {} now resolves to '{}' instead of '{}'",
        kind,
        device_id,
        actual_name,
        expected_name
    ))
}

pub(super) fn device_name_mismatch(expected_name: Option<&str>, actual_name: Option<&str>) -> bool {
    match (
        clean_expected_device_name(expected_name),
        actual_name.and_then(|name| clean_expected_device_name(Some(name))),
    ) {
        (Some(expected), Some(actual)) => expected != actual,
        (Some(_), None) => true,
        _ => false,
    }
}

pub(super) fn preflight_midi_routes(routes: &[PreparedMidiRoute]) -> Result<()> {
    if routes.is_empty() {
        return Ok(());
    }
    let midi_in = MidiInput::new("MIDIMaster preflight")?;
    let midi_out = MidiOutput::new("MIDIMaster preflight")?;
    for route in routes {
        resolve_input_port(
            &midi_in,
            &route.input_device_id,
            route.input_device_name.as_deref(),
        )?;
        resolve_output_port(
            &midi_out,
            &route.output_device_id,
            route.output_device_name.as_deref(),
        )?;
    }
    Ok(())
}

pub(super) fn log_route_device_mismatch(
    kind: &str,
    device_id: &str,
    expected_name: &str,
    actual_name: Option<&str>,
) {
    run_logger::warn(
        "midi",
        "route_device_mismatch",
        &format!(
            "kind={} device_id={} expected_name={} actual_name={}",
            kind,
            device_id,
            expected_name,
            actual_name.unwrap_or("<missing>")
        ),
    );
}

pub(super) fn enumerate_ports(midi: &impl MidiIO, fallback: &str) -> Vec<DeviceInfo> {
    midi.ports()
        .iter()
        .enumerate()
        .map(|(index, port)| DeviceInfo {
            id: format!("{MIDI_PORT_PREFIX}{index}"),
            name: midi
                .port_name(port)
                .unwrap_or_else(|_| format!("{fallback} {index}")),
        })
        .collect()
}

struct PortKind {
    key: &'static str,
    label: &'static str,
}
const INPUT: PortKind = PortKind {
    key: "input",
    label: "Input",
};
const OUTPUT: PortKind = PortKind {
    key: "output",
    label: "Output",
};

impl PortKind {
    fn port_at<M: MidiIO>(&self, midi: &M, index: usize) -> Result<(M::Port, String)> {
        let port = midi
            .ports()
            .into_iter()
            .nth(index)
            .ok_or_else(|| anyhow!("MIDI {} port not found", self.key))?;
        let name = midi
            .port_name(&port)
            .unwrap_or_else(|_| format!("{} {index}", self.label));
        Ok((port, name))
    }

    fn resolve<M: MidiIO>(
        &self,
        midi: &M,
        id: &str,
        expected: Option<&str>,
    ) -> Result<(M::Port, String)> {
        let index = parse_midi_port_index(id, self.key)?;
        let (port, name) = self.port_at(midi, index)?;
        validate_expected_device_name(self.key, id, expected, &name)?;
        Ok((port, name))
    }
}

pub(super) fn resolve_input_port(
    midi: &MidiInput,
    id: &str,
    expected: Option<&str>,
) -> Result<(MidiInputPort, String)> {
    INPUT.resolve(midi, id, expected)
}
pub(super) fn resolve_output_port(
    midi: &MidiOutput,
    id: &str,
    expected: Option<&str>,
) -> Result<(MidiOutputPort, String)> {
    OUTPUT.resolve(midi, id, expected)
}
pub(super) fn current_input_port_name(id: &str) -> Result<String> {
    let index = parse_midi_port_index(id, INPUT.key)?;
    INPUT
        .port_at(&MidiInput::new("MIDIMaster")?, index)
        .map(|(_, name)| name)
}
pub(super) fn current_output_port_name(id: &str) -> Result<String> {
    let index = parse_midi_port_index(id, OUTPUT.key)?;
    OUTPUT
        .port_at(&MidiOutput::new("MIDIMaster")?, index)
        .map(|(_, name)| name)
}

pub(super) fn inventory_generation(kind: &str) -> u64 {
    if kind == "input" {
        INPUT_DEVICE_GENERATION.load(Ordering::Relaxed)
    } else {
        OUTPUT_DEVICE_GENERATION.load(Ordering::Relaxed)
    }
}
