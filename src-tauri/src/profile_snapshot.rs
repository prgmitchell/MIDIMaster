use crate::bindings::BindingKey;
use crate::model::{
    AssignMode, AuxiliaryControl, Binding, FaderModifierKind, MidiControl, MidiMode, Profile,
};
use std::collections::HashMap;
use std::ops::Deref;

impl From<&BindingKey> for MidiControl {
    fn from(key: &BindingKey) -> Self {
        Self {
            channel: key.channel,
            controller: key.controller,
            msg_type: key.msg_type.clone(),
        }
    }
}

/// Immutable active-profile state with precomputed MIDI lookup tables.
///
/// Runtime readers clone an `Arc<ProfileSnapshot>`, avoiding a deep profile
/// clone for every MIDI event or feedback refresh. Writers build and publish a
/// fresh snapshot only after a profile mutation succeeds.
#[derive(Debug)]
pub(crate) struct ProfileSnapshot {
    profile: Profile,
    pub(crate) feedback_needs: crate::audio::target_state::FeedbackSyncNeeds,
    by_id: HashMap<String, usize>,
    modifiers: HashMap<BindingKey, (usize, usize)>,
    exact_bindings: HashMap<BindingKey, usize>,
    fallback_bindings: HashMap<MidiControl, Option<usize>>,
    pub(crate) allow_single_device_fallback: bool,
}

impl ProfileSnapshot {
    pub(crate) fn new(profile: Profile) -> Self {
        let mut by_id = HashMap::with_capacity(profile.bindings.len());
        let mut modifiers = HashMap::new();
        let mut exact_bindings = HashMap::with_capacity(profile.bindings.len());
        let mut fallback_bindings = HashMap::with_capacity(profile.bindings.len());
        for (index, binding) in profile.bindings.iter().enumerate() {
            by_id.entry(binding.id.clone()).or_insert(index);
            for (position, (_, control, _)) in binding.modifier_controls().enumerate() {
                modifiers
                    .entry(BindingKey::from_aux(control))
                    .or_insert((index, position));
            }
            exact_bindings
                .entry(BindingKey::from_binding(binding))
                .or_insert(index);
            fallback_bindings
                .entry(binding.control.clone())
                .and_modify(|candidate| *candidate = None)
                .or_insert(Some(index));
        }
        Self {
            allow_single_device_fallback: crate::midi_reconciliation::allows_single_device_fallback(
                &profile,
            ),
            feedback_needs: crate::audio::target_state::feedback_sync_needs(&profile),
            profile,
            by_id,
            modifiers,
            exact_bindings,
            fallback_bindings,
        }
    }

    pub(crate) fn profile(&self) -> &Profile {
        &self.profile
    }

    pub(crate) fn binding_by_id(&self, id: &str) -> Option<&Binding> {
        self.profile.bindings.get(*self.by_id.get(id)?)
    }

    pub(crate) fn find_modifier(
        &self,
        key: &BindingKey,
    ) -> Option<(&Binding, FaderModifierKind, &AuxiliaryControl, &AssignMode)> {
        let &(owner, position) = self.modifiers.get(key)?;
        let binding = &self.profile.bindings[owner];
        let (kind, control, mode) = binding.modifier_controls().nth(position)?;
        Some((binding, kind, control, mode))
    }

    /// A relative message is a delta, and buttons and modifiers carry edges.
    /// Only positions can safely be replaced by the latest sample in a batch.
    pub(crate) fn requires_ordered_input(&self, key: &BindingKey) -> bool {
        self.modifiers.contains_key(key)
            || self
                .find_binding(key, true)
                .is_some_and(|b| b.mode == MidiMode::Relative || b.is_button_binding())
    }

    pub(crate) fn find_binding(
        &self,
        key: &BindingKey,
        allow_stale_device_fallback: bool,
    ) -> Option<&Binding> {
        if let Some(index) = self.exact_bindings.get(key) {
            return self.profile.bindings.get(*index);
        }
        if !allow_stale_device_fallback || !self.allow_single_device_fallback {
            return None;
        }
        let index = self
            .fallback_bindings
            .get(&MidiControl::from(key))?
            .as_ref()?;
        self.profile.bindings.get(*index)
    }
}

impl Deref for ProfileSnapshot {
    type Target = Profile;

    fn deref(&self) -> &Self::Target {
        &self.profile
    }
}
