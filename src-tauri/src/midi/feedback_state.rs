use super::*;
use std::collections::{BTreeMap, VecDeque};

struct OutputValue {
    input: String,
    bytes: Vec<u8>,
    pending: bool,
    retire: bool,
}

// An open port can be ready long before the controller behind it.
pub(super) enum StartupInput {
    Waiting(Arc<AtomicBool>),
    Settling,
    Seen,
}

impl MidiInputRoute {
    fn late_input_due(&mut self, allow_replay: bool) -> bool {
        match &self.startup_input {
            StartupInput::Waiting(seen) if seen.load(Ordering::Acquire) => {
                run_logger::info(
                    "midi",
                    "first_control_input",
                    &format!(
                        "input_device_id={} output_device_id={} periodic_feedback={} replay_scheduled={}",
                        self.input_device_id, self.output_device_id, self.periodic_feedback, allow_replay
                    ),
                );
                // Give the dispatcher a cycle to apply the first gesture. Read
                // current values at replay time, never capture a stale snapshot.
                self.startup_input = if allow_replay {
                    StartupInput::Settling
                } else {
                    StartupInput::Seen
                };
                false
            }
            StartupInput::Settling => {
                self.startup_input = StartupInput::Seen;
                allow_replay
            }
            _ => false,
        }
    }
}

/// One current value per physical address. A reconnect invalidates delivery
/// without losing the latest desired state, including auxiliary indicators.
#[derive(Default)]
pub(super) struct OutputFeedback {
    values: BTreeMap<(u8, u8), OutputValue>,
    startup_replays: VecDeque<(Instant, u64)>,
    last_resync: Option<Instant>,
}

impl OutputFeedback {
    pub(super) fn connected(&mut self, now: Instant) {
        // A port can accept writes before its controller (or network peer) is
        // listening. Retry only after a real open, using the current values.
        self.invalidate(None);
        self.startup_replays = [2, 10, 30]
            .map(|secs| (now + Duration::from_secs(secs), secs))
            .into();
        self.last_resync = None;
    }

    fn replay_if_due(&mut self, now: Instant) -> Option<u64> {
        // A delayed poll or a resume from sleep needs just one replay.
        let mut due = None;
        while self
            .startup_replays
            .front()
            .is_some_and(|(at, _)| *at <= now)
        {
            due = self.startup_replays.pop_front().map(|(_, secs)| secs);
        }
        if due.is_some() {
            self.invalidate(None);
        }
        due
    }

    fn needs_late_replay(&self, now: Instant) -> bool {
        // A scheduled replay already covers early input. Avoid duplicating a
        // manual resync when the user immediately tests the controller.
        self.startup_replays.is_empty()
            && self
                .last_resync
                .is_none_or(|at| now.duration_since(at) >= Duration::from_secs(2))
    }

    pub(super) fn stage(
        &mut self,
        input: &str,
        controller: u8,
        messages: &[Vec<u8>],
        force: bool,
    ) -> bool {
        let mut changed = false;
        for bytes in messages {
            let status = bytes[0];
            let address = match status & 0xf0 {
                0xe0 => 0,          // Pitch bend has one value per channel.
                0xd0 => controller, // MCU uses the logical controller as its meter strip.
                _ => bytes[1],
            };
            let entry = self
                .values
                .entry((status, address))
                .or_insert_with(|| OutputValue {
                    input: input.to_owned(),
                    bytes: bytes.clone(),
                    pending: true,
                    retire: false,
                });
            if entry.input != input {
                entry.input = input.to_owned();
            }
            if entry.bytes != *bytes {
                entry.bytes.clone_from(bytes);
                entry.pending = true;
            }
            entry.retire = false;
            entry.pending |= force;
            changed |= entry.pending;
        }
        changed
    }

    pub(super) fn invalidate(&mut self, input: Option<&str>) {
        for entry in self.values.values_mut() {
            if input.is_none_or(|input| input == entry.input) {
                entry.pending |= !entry.retire;
            }
        }
    }

    fn retire_profile(&mut self) {
        self.values.retain(|_, value| {
            value.retire = true;
            value.pending
        });
    }

    pub(super) fn forget_input(&mut self, input: &str) {
        self.values.retain(|_, value| value.input != input);
    }

    fn pending(&self) -> bool {
        self.values.values().any(|v| v.pending)
    }

    pub(super) fn flush<E>(
        &mut self,
        mut send: impl FnMut(&[u8]) -> Result<(), E>,
    ) -> Result<(), E> {
        // Ordered CC addresses also write the X-Touch ring mode before its value.
        for value in self.values.values_mut().filter(|v| v.pending) {
            send(&value.bytes)?;
            value.pending = false;
        }
        self.values
            .retain(|_, value| !value.retire || value.pending);
        Ok(())
    }
}

pub(super) fn is_korg_studio_scene_change(bytes: &[u8]) -> bool {
    matches!(
        bytes,
        [
            0xf0,
            0x42,
            0x40..=0x4f,
            0,
            1,
            0x37,
            2,
            0,
            0,
            0x4f,
            0..=4,
            0xf7
        ]
    )
}

impl MidiManager {
    pub(crate) fn with_forced_feedback<T>(
        &mut self,
        force: bool,
        send: impl FnOnce(&mut Self) -> T,
    ) -> T {
        let previous = self.force_feedback;
        self.force_feedback |= force;
        let result = send(self);
        self.force_feedback = previous;
        result
    }

    pub(crate) fn feedback_context(&self) -> (Vec<(String, String)>, u64) {
        (self.active_routes(), self.feedback_revision)
    }

    pub(crate) fn retire_feedback_cleanup(&mut self) {
        for output in self.output_routes.values_mut() {
            output.feedback.retire_profile();
        }
        self.feedback_revision = self.feedback_revision.wrapping_add(1);
    }

    pub(crate) fn clear_feedback_history(&mut self) {
        self.feedback_revision = self.feedback_revision.wrapping_add(1);
        for output in self.output_routes.values_mut() {
            output.feedback.values.clear();
        }
    }

    pub(crate) fn request_feedback_resync(&self, input: &str) -> Result<()> {
        let route = self
            .input_routes
            .get(input)
            .ok_or_else(|| anyhow!("MIDI route is disconnected"))?;
        route.resync_requested.store(true, Ordering::Release);
        Ok(())
    }

    pub(crate) fn refresh_pending_feedback(&mut self, periodic: bool) {
        let now = Instant::now();
        let mut replays = HashMap::new();
        for route in self.input_routes.values_mut() {
            let Some(output) = self.output_routes.get_mut(&route.output_device_id) else {
                continue;
            };
            let reset = route.resync_requested.swap(false, Ordering::AcqRel);
            let late = route.late_input_due(!reset && output.feedback.needs_late_replay(now));
            if reset || late || (periodic && route.periodic_feedback) {
                // Scene changes reset the physical unit, including shared routes.
                output
                    .feedback
                    .invalidate((!reset).then_some(route.input_device_id.as_str()));
            }
            if reset {
                output.feedback.last_resync = Some(now);
                replays.insert(
                    &route.output_device_id,
                    ("feedback_resync", &route.input_device_id),
                );
            } else if late {
                replays
                    .entry(&route.output_device_id)
                    .or_insert(("late_input_feedback_replay", &route.input_device_id));
            }
        }
        let pending: Vec<_> = self
            .output_routes
            .iter_mut()
            .filter_map(|(id, output)| {
                let feedback = &mut output.feedback;
                let timed = feedback.replay_if_due(now);
                let report = replays
                    .get(id)
                    .map(|(event, input)| (*event, format!("input_device_id={input}")))
                    .or_else(|| {
                        timed.map(|seconds| {
                            ("startup_feedback_replay", format!("delay_s={seconds}"))
                        })
                    })
                    .map(|(event, detail)| {
                        let messages = feedback
                            .values
                            .values()
                            .filter(|v| v.pending)
                            .map(|v| v.bytes.as_slice());
                        let summary = replay_summary(messages);
                        let cached = feedback.values.len();
                        (
                            event,
                            format!(
                                "output_device_id={id} {detail} cached_messages={cached} {summary}"
                            ),
                        )
                    });
                let pending = feedback.pending();
                (pending || report.is_some()).then(|| (id.clone(), pending, report))
            })
            .collect();
        for (output, has_messages, report) in pending {
            let status = if !has_messages {
                "empty"
            } else if self.flush_output_feedback(&output).is_ok() {
                "ok"
            } else {
                "failed"
            };
            if let Some((event, summary)) = report {
                run_logger::info("midi", event, &format!("{summary} driver_flush={status}"));
            }
        }
    }
}
