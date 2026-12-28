import { buttonVisualBehavior, bindingHasIntegrationTarget } from "../../core/binding_model.js";
import { createFrameBatcher, volumePayloadKey } from "../render_batching.js";

/** midi display workflow. */
export function createMidiDisplay({
  BACKEND_ECHO_SUPPRESSION_MS,
  FADER_TRIGGER_FLASH_MIN_MS,
  INTEGRATION_ACTIVE_ECHO_SUPPRESSION_MS,
  updateIntegrationStateFromEventPayload,
  audioState,
  features,
  liveState,
  midiControlSignature,
  profileState,
  resolveTargetKey,
  targetsMatch,
}) {
  function updateFocusedSessionState(session) {
    const next = session && typeof session === "object" ? session : null;
    if (JSON.stringify(next) === JSON.stringify(audioState.focusedSession ?? null)) return;
    audioState.focusedSession = next;
    const bindings = features.bindings;
    if (bindings?.isBindingInteractionActive()) bindings.updateBindingTargetDisplays();
    else bindings?.updateBindingValues();
  }

  function flashBindingTrigger(id, item, button) {
    if (!id) return;
    if (!button) {
      const now = Date.now();
      const previous = Number(liveState.bindingTriggerFlashTimes[id] || 0);
      if (previous > 0 && now - previous < FADER_TRIGGER_FLASH_MIN_MS) return;
      liveState.bindingTriggerFlashTimes[id] = now;
    }
    if (!item) return;
    item.classList.add("triggered");
    clearTimeout(item._triggerTimer);
    item._triggerTimer = setTimeout(() => item.classList.remove("triggered"), 300);
  }

  // The native dispatcher has already applied every relative step. Rendering
  // can safely keep just the final position, while preserving button edges.
  const inputs = createFrameBatcher({
    keyFor: (event) => event.binding_id,
    shouldPreserve: (event) => event.button,
    onFlush: (events) => events.forEach(applyInput),
  });

  function queueMidiUiEvent(payload) {
    const raw = payload.value_14 != null ? payload.value_14 / 16383 : payload.value / 127;
    liveState.liveMidiValuesByControl.set(midiControlSignature(payload.device_id, payload), raw);
    if (payload.mapped) inputs.queue({ ...payload.mapped, inputValue: raw });
  }

  function applyInput({ profile, binding_id: id, button, position, toggle, inputValue }) {
    if (profile !== profileState.name) return;
    const binding = profileState.bindingLookupIndex.findById(id);
    if (!binding) return;
    const row = features.bindings.getRenderedBindingRefs(id);
    flashBindingTrigger(id, row?.item, button);
    if (!button) {
      liveState.bindingLastValues[id] = position;
      if (row?.slider) features.bindings.setSliderVolume(row.slider, position, { bindingId: id, markMidiUpdate: true });
      return;
    }
    if (buttonVisualBehavior(binding) === "momentary") {
      liveState.bindingLastValues[id] = inputValue;
    } else if (typeof toggle === "boolean") {
      liveState.bindingLastValues[id] = Number(toggle);
      if (binding.action === "ToggleMute") liveState.bindingMuteValues[id] = toggle;
    }
    features.bindings.syncButtonVisualState(binding, { inputValue });
  }

  function resetLiveValues() {
    inputs.clear();
    volumes.clear();
    liveState.lastVolumeUpdateAt = 0;
    liveState.liveMidiValuesByControl.clear();
    for (const values of [
      liveState.bindingLastValues,
      liveState.bindingMuteValues,
      liveState.bindingInteractionTimes,
      liveState.bindingTriggerFlashTimes,
    ]) {
      for (const id of Object.keys(values)) delete values[id];
    }
  }

  const volumes = createFrameBatcher({
    keyFor: volumePayloadKey,
    onFlush: (events) => {
      const now = Date.now();
      for (const event of events) applyVolume(event, now);
    },
  });

  function queueVolumeUpdatePayload(payload) {
    if (!payload || typeof payload !== "object") return;
    liveState.lastVolumeUpdateAt = Date.now();
    volumes.queue(payload);
  }

  function acceptsFeedback(entry, now) {
    if (!entry || now - Number(entry.slider.dataset.lastMidiUpdate || 0) <= BACKEND_ECHO_SUPPRESSION_MS) {
      return false;
    }
    const lastInteraction = Number(liveState.bindingInteractionTimes[entry.bindingId] || 0);
    if (!lastInteraction || now - lastInteraction >= INTEGRATION_ACTIVE_ECHO_SUPPRESSION_MS) return true;
    const binding = profileState.bindingLookupIndex.findLastById(entry.bindingId);
    return !binding || !bindingHasIntegrationTarget(binding);
  }

  function applyVolume(payload, now) {
    updateIntegrationStateFromEventPayload(payload);
    if (Object.hasOwn(payload, "focus_session")) updateFocusedSessionState(payload.focus_session);

    const { binding_id: id, volume, target } = payload;
    const binding = id && profileState.bindingLookupIndex.findById(id);
    const behavior = binding && buttonVisualBehavior(binding);
    if (behavior) {
      const inputValue = typeof payload.input_value === "number" ? payload.input_value : null;
      const value = behavior === "momentary" ? inputValue : volume;
      if (typeof value === "number") {
        liveState.bindingLastValues[id] = value;
        features.bindings.syncButtonVisualState(binding, {
          ...(behavior === "stateful" ? { stateValue: value } : {}),
          ...(inputValue != null ? { inputValue } : {}),
        });
      }
    }

    const index = features.bindings.getRenderedBindingIndex();
    const direct = id && index.volumeEntry(id);
    if (acceptsFeedback(direct, now)) features.bindings.setSliderVolume(direct.slider, volume, { bindingId: id });
    const mirrors = index.matchVolumeTargets(target, {
      targetsMatch,
      resolveTargetKey,
      metadata: [audioState.sessions, audioState.playbackDevices, audioState.recordingDevices, audioState.focusedSession],
    });
    for (const entry of mirrors) {
      if (entry.bindingId !== id && acceptsFeedback(entry, now)) features.bindings.setSliderVolume(entry.slider, volume);
    }
  }

  return { updateFocusedSessionState, queueMidiUiEvent, queueVolumeUpdatePayload, resetLiveValues };
}
