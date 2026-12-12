use crate::bindings::BindingKey;
use crate::model::{MidiEvent, MidiMessageType};
use crate::profile_snapshot::ProfileSnapshot;
use crate::run_logger;
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

const DEFAULT_MAX_PENDING_KEYS: usize = 256;
const DEFAULT_MAX_PRESERVED_EVENTS: usize = 512;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct MidiEventQueueStats {
    pub(crate) coalesced: u64,
    pub(crate) dropped: u64,
}

#[derive(Debug)]
struct QueuedMidiEvent {
    sequence: u64,
    event: MidiEvent,
    #[cfg(feature = "perf-audit")]
    audit: crate::perf_audit::MidiEnqueueToken,
}

pub(crate) struct MidiEventQueue {
    profile: Option<Arc<ProfileSnapshot>>,
    pending_latest: HashMap<BindingKey, QueuedMidiEvent>,
    preserved: VecDeque<QueuedMidiEvent>,
    max_pending_keys: usize,
    max_preserved_events: usize,
    next_sequence: u64,
    stats: MidiEventQueueStats,
    #[cfg(feature = "perf-audit")]
    audit: MidiEventQueueAuditSnapshot,
}

#[cfg(feature = "perf-audit")]
#[derive(Debug, Default, Clone, Copy, serde::Serialize)]
pub(crate) struct MidiEventQueueAuditSnapshot {
    pub(crate) pending_continuous: usize,
    pub(crate) pending_preserved: usize,
    pub(crate) enqueued: u64,
    pub(crate) drained: u64,
    pub(crate) coalesced: u64,
    pub(crate) dropped: u64,
}

impl Default for MidiEventQueue {
    fn default() -> Self {
        Self::new(DEFAULT_MAX_PENDING_KEYS, DEFAULT_MAX_PRESERVED_EVENTS)
    }
}

impl MidiEventQueue {
    // Published with the active snapshot. The device callback only needs the
    // queue lock, even while a profile write or port close is in progress.
    pub(crate) fn set_profile(&mut self, profile: Option<Arc<ProfileSnapshot>>) {
        self.profile = profile;
    }

    pub(crate) fn discard(&mut self, remove: impl Fn(&BindingKey) -> bool) {
        self.pending_latest.retain(|key, _| !remove(key));
        self.preserved
            .retain(|queued| !remove(&BindingKey::from_event(&queued.event)));
    }

    pub(crate) fn new(max_pending_keys: usize, max_preserved_events: usize) -> Self {
        Self {
            profile: None,
            pending_latest: HashMap::new(),
            preserved: VecDeque::new(),
            max_pending_keys,
            max_preserved_events,
            next_sequence: 0,
            stats: MidiEventQueueStats::default(),
            #[cfg(feature = "perf-audit")]
            audit: MidiEventQueueAuditSnapshot::default(),
        }
    }

    pub(crate) fn enqueue(&mut self, event: MidiEvent) {
        #[cfg(feature = "perf-audit")]
        let audit = {
            self.audit.enqueued = self.audit.enqueued.saturating_add(1);
            crate::perf_audit::record_midi_enqueue(&event)
        };

        // Preserve button edges in order. A full continuous queue can still
        // replace an older event for the same control.
        let key = (!should_preserve_event(&event))
            .then(|| BindingKey::from_event(&event))
            .filter(|key| {
                !self
                    .profile
                    .as_ref()
                    .is_some_and(|p| p.requires_ordered_input(key))
            });
        let full = match &key {
            Some(key) => {
                self.pending_latest.len() >= self.max_pending_keys
                    && !self.pending_latest.contains_key(key)
            }
            None => self.preserved.len() >= self.max_preserved_events,
        };
        if full {
            self.stats.dropped += 1;
            #[cfg(feature = "perf-audit")]
            {
                self.audit.dropped = self.audit.dropped.saturating_add(1);
            }
            return;
        }

        let queued = QueuedMidiEvent {
            sequence: self.next_sequence,
            event,
            #[cfg(feature = "perf-audit")]
            audit,
        };
        self.next_sequence = self.next_sequence.saturating_add(1);
        let Some(key) = key else {
            self.preserved.push_back(queued);
            return;
        };
        if self.pending_latest.insert(key, queued).is_some() {
            self.stats.coalesced += 1;
            #[cfg(feature = "perf-audit")]
            {
                self.audit.coalesced = self.audit.coalesced.saturating_add(1);
            }
        }
    }

    pub(crate) fn drain(&mut self) -> Vec<MidiEvent> {
        self.drain_queued()
            .into_iter()
            .map(|queued| queued.event)
            .collect()
    }

    #[cfg(feature = "perf-audit")]
    pub(crate) fn drain_audited(
        &mut self,
    ) -> Vec<(MidiEvent, crate::perf_audit::MidiEnqueueToken)> {
        self.drain_queued()
            .into_iter()
            .map(|queued| (queued.event, queued.audit))
            .collect()
    }

    fn drain_queued(&mut self) -> Vec<QueuedMidiEvent> {
        let mut events = Vec::with_capacity(self.preserved.len() + self.pending_latest.len());
        events.extend(self.preserved.drain(..));
        events.extend(self.pending_latest.drain().map(|(_, event)| event));
        events.sort_by_key(|event| event.sequence);
        #[cfg(feature = "perf-audit")]
        {
            self.audit.drained = self.audit.drained.saturating_add(events.len() as u64);
        }
        events
    }

    pub(crate) fn take_stats(&mut self) -> MidiEventQueueStats {
        std::mem::take(&mut self.stats)
    }

    #[cfg(feature = "perf-audit")]
    pub(crate) fn audit_snapshot(&self) -> MidiEventQueueAuditSnapshot {
        MidiEventQueueAuditSnapshot {
            pending_continuous: self.pending_latest.len(),
            pending_preserved: self.preserved.len(),
            ..self.audit
        }
    }

    #[cfg(feature = "perf-audit")]
    pub(crate) fn audit_reset(&mut self) {
        self.pending_latest.clear();
        self.preserved.clear();
        self.stats = MidiEventQueueStats::default();
        self.audit = MidiEventQueueAuditSnapshot::default();
    }
}

fn should_preserve_event(event: &MidiEvent) -> bool {
    match event.msg_type {
        MidiMessageType::Note | MidiMessageType::ProgramChange => true,
        MidiMessageType::ControlChange => event.value == 0 || event.value == 127,
        MidiMessageType::PitchBend | MidiMessageType::ChannelPressure => false,
    }
}

pub(crate) fn log_queue_stats(stats: MidiEventQueueStats) {
    if stats.coalesced > 0 {
        run_logger::debug(
            "midi_queue",
            "events_coalesced",
            &format!("count={}", stats.coalesced),
        );
    }
    if stats.dropped > 0 {
        run_logger::warn(
            "midi_queue",
            "events_dropped",
            &format!("count={}", stats.dropped),
        );
    }
}
