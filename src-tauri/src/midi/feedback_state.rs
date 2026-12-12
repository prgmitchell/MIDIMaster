use super::*;
use std::collections::{BTreeMap, VecDeque};

struct OutputValue {
    input: String,
    bytes: Vec<u8>,
    pending: bool,
    retire: bool,
}

/// One current value per physical address. A reconnect invalidates delivery
/// without losing the latest desired state, including auxiliary indicators.
#[derive(Default)]
pub(super) struct OutputFeedback {
    values: BTreeMap<(u8, u8), OutputValue>,
    startup_replays: VecDeque<Instant>,
}

impl OutputFeedback {
    pub(super) fn connected(&mut self, now: Instant) {
        // A port can accept writes before its controller (or network peer) is
        // listening. Retry only after a real open, using the current values.
        self.invalidate(None);
        self.startup_replays = [2, 10, 30]
            .map(|secs| now + Duration::from_secs(secs))
            .into();
    }

    fn replay_if_due(&mut self, now: Instant) -> bool {
        // A delayed poll or a resume from sleep needs just one replay.
        let mut due = false;
        while self.startup_replays.front().is_some_and(|at| *at <= now) {
            self.startup_replays.pop_front();
            due = true;
        }
        if due {
            self.invalidate(None);
        }
        due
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
        for route in self.input_routes.values() {
            let reset = route.resync_requested.swap(false, Ordering::AcqRel);
            if reset || (periodic && route.periodic_feedback) {
                if let Some(output) = self.output_routes.get_mut(&route.output_device_id) {
                    // Scene changes reset the physical unit, including shared routes.
                    output
                        .feedback
                        .invalidate((!reset).then_some(route.input_device_id.as_str()));
                    if reset {
                        run_logger::info(
                            "midi",
                            "feedback_resync",
                            &format!(
                                "input_device_id={} output_device_id={} cached_messages={}",
                                route.input_device_id,
                                route.output_device_id,
                                output.feedback.values.len()
                            ),
                        );
                    }
                }
            }
        }
        let pending: Vec<_> = self
            .output_routes
            .iter_mut()
            .filter_map(|(id, output)| {
                if output.feedback.replay_if_due(now) {
                    run_logger::info(
                        "midi",
                        "startup_feedback_replay",
                        &format!(
                            "output_device_id={id} cached_messages={}",
                            output.feedback.values.len()
                        ),
                    );
                }
                output.feedback.pending().then(|| id.clone())
            })
            .collect();
        for output in pending {
            let _ = self.flush_output_feedback(&output);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drain(state: &mut OutputFeedback) -> Vec<Vec<u8>> {
        let mut sent = Vec::new();
        state
            .flush(|bytes| {
                sent.push(bytes.to_vec());
                Ok::<_, ()>(())
            })
            .unwrap();
        sent
    }

    #[test]
    fn quiet_until_value_changes_or_its_route_requests_a_refresh() {
        let mut state = OutputFeedback::default();
        let a = vec![vec![0xb0, 21, 127]];
        let b = vec![vec![0xb0, 22, 0]];
        assert!(state.stage("A", 21, &a, false));
        assert!(state.stage("B", 22, &b, false));
        assert_eq!(drain(&mut state).len(), 2);
        assert!(!state.stage("A", 21, &a, false));
        assert!(drain(&mut state).is_empty());
        state.invalidate(Some("B"));
        assert_eq!(drain(&mut state), b);
        state.invalidate(None);
        assert_eq!(drain(&mut state).len(), 2);
        state.forget_input("B");
        state.invalidate(None);
        assert_eq!(drain(&mut state), a);
        assert!(state.stage("A", 21, &a, true)); // Explicit latch restore.
    }

    #[test]
    fn partial_write_retries_latest_value_and_reconnect_replays_the_whole_ring() {
        let mut state = OutputFeedback::default();
        let ring = vec![vec![0xb0, 1, 2], vec![0xb0, 9, 7]];
        state.stage("A", 9, &ring, false);
        assert!(state
            .flush(|bytes| if bytes[1] == 9 { Err(()) } else { Ok(()) })
            .is_err());
        let updated = vec![ring[0].clone(), vec![0xb0, 9, 11]];
        state.stage("A", 9, &updated, false);
        assert_eq!(drain(&mut state), vec![updated[1].clone()]);
        state.invalidate(None);
        assert_eq!(drain(&mut state), updated);
    }

    #[test]
    fn removed_output_is_cleared_once_even_if_the_initial_write_fails() {
        let mut state = OutputFeedback::default();
        let off = vec![vec![0xb0, 21, 0]];
        state.stage("A", 21, &off, false);
        assert!(state.flush(|_| Err(())).is_err());
        state.retire_profile();
        assert_eq!(drain(&mut state), off);
        state.invalidate(None);
        assert!(drain(&mut state).is_empty());
    }

    #[test]
    fn meters_and_pitch_bend_use_physical_addresses() {
        let mut state = OutputFeedback::default();
        state.stage("A", 0, &[vec![0xd0, 5]], false);
        state.stage("A", 1, &[vec![0xd0, 21]], false);
        state.stage("A", 0, &[vec![0xe0, 127, 1]], false);
        state.stage("A", 0, &[vec![0xe0, 0, 2]], false);
        assert_eq!(
            drain(&mut state),
            [vec![0xd0, 5], vec![0xd0, 21], vec![0xe0, 0, 2]]
        );
    }

    #[test]
    fn korg_scene_loaded_is_distinct_from_other_sysex_and_controller_input() {
        let valid = [0xf0, 0x42, 0x4f, 0, 1, 0x37, 2, 0, 0, 0x4f, 4, 0xf7];
        assert!(is_korg_studio_scene_change(&valid));
        assert!(!is_korg_studio_scene_change(&valid[..11]));
        for (index, value) in [(1, 0x41), (2, 0x50), (5, 0x36), (9, 0x14), (10, 5)] {
            let mut other = valid;
            other[index] = value;
            assert!(!is_korg_studio_scene_change(&other));
        }
        assert!(!is_korg_studio_scene_change(&[0xb0, 21, 127]));
    }
}
