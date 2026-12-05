import { buttonEvent } from "../../../plugin_sources/shared/runtime.js";
import {
  clamp01,
  clampHueBri,
  huePowerWriteBody,
  BRIGHTNESS_EPSILON,
  volumeToHueBri,
  normalizeHueButtonAction,
} from "./protocol.js";

/** actions workflow. */
export function createActions({
  ctx,
  groupLightIdsByKey,
  lastQueuedVolumeByKey,
  targets,
  queueHueWrite,
  state,
  stateByKey,
  syncFeedbackForKey,
}) {
  function* affectedKeys(target) {
    const key = targets.targetKey(target.kind, target.id);
    yield key;
    if (target.kind === "group") {
      for (const id of groupLightIdsByKey.get(key) || []) yield targets.targetKey("light", id);
    }
  }

  function rememberIntentForTargetAndMembers(target, intent) {
    for (const key of affectedKeys(target)) targets.rememberLocalIntent(key, intent);
  }

  function rememberQueuedVolumeForTargetAndMembers(target, volume) {
    const next = clamp01(volume);
    for (const key of affectedKeys(target)) lastQueuedVolumeByKey.set(key, next);
  }

  function updateOptimisticState(target, nextState) {
    const key = targets.targetKey(target.kind, target.id);
    const current = stateByKey.get(key) || {
      id: target.id,
      name: target.name,
      kind: target.kind,
      bri: targets.savedBriForKey(key),
    };
    const bri = nextState.bri == null ? clampHueBri(current.bri) : clampHueBri(nextState.bri);
    const next = {
      ...current,
      ...nextState,
      id: String(target.id),
      name: current.name || target.name,
      kind: target.kind,
      bri,
    };
    stateByKey.set(key, next);
    targets.rememberNonzeroBri(key, bri);

    if (target.kind !== "group") return;
    const lightIds = groupLightIdsByKey.get(key) || [];
    for (const lightId of lightIds) {
      const lightKey = targets.targetKey("light", lightId);
      const lightCurrent = stateByKey.get(lightKey) || {
        id: String(lightId),
        name: `Hue Light ${lightId}`,
        kind: "light",
        bri,
      };
      const lightNext = {
        ...lightCurrent,
        on: next.on,
        bri,
      };
      stateByKey.set(lightKey, lightNext);
      targets.rememberNonzeroBri(lightKey, bri);
    }
  }

  async function syncAffectedFeedback(target, skipBindingId = "") {
    for (const key of affectedKeys(target)) {
      await syncFeedbackForKey(key, { silent: true, skipBindingId, forceHardwareFeedback: true });
    }
  }

  function rememberPowerState(target, on, bri) {
    updateOptimisticState(target, { on, bri });
    rememberIntentForTargetAndMembers(target, on ? { on, bri } : { on: false });
    rememberQueuedVolumeForTargetAndMembers(target, on ? clamp01(bri / 254) : 0);
  }

  function queueToggleWrite(target, on) {
    const key = targets.targetKey(target.kind, target.id);
    const body = on
      ? { on: true, bri: targets.savedBriForKey(key), transitiontime: 0 }
      : { on: false, transitiontime: 0 };
    queueHueWrite(target.kind, target.id, body, { fanoutGroup: false });
  }

  function queuePowerActionWrite(target, buttonAction) {
    const key = targets.targetKey(target.kind, target.id);
    const body = huePowerWriteBody(buttonAction, targets.savedBriForKey(key));
    if (!body) return null;
    queueHueWrite(target.kind, target.id, body, { fanoutGroup: false });
    return body;
  }

  function queueVolumeWrite(target, value, options = null) {
    const key = targets.targetKey(target.kind, target.id);
    const volume = clamp01(value);
    const force = Boolean(options?.force);
    const previousQueued = lastQueuedVolumeByKey.get(key);
    if (
      !force &&
      typeof previousQueued === "number" &&
      Math.abs(previousQueued - volume) < BRIGHTNESS_EPSILON
    ) {
      return;
    }

    rememberQueuedVolumeForTargetAndMembers(target, volume);
    if (volume <= 0) {
      queueHueWrite(target.kind, target.id, { on: false, transitiontime: 0 }, { fanoutGroup: false });
      return;
    }

    const bri = volumeToHueBri(volume);
    targets.rememberNonzeroBri(key, bri);
    queueHueWrite(target.kind, target.id, { on: true, bri, transitiontime: 0 }, { fanoutGroup: true });
  }

  function normalizeBatchTargets(payload) {
    const rawTargets = Array.isArray(payload?.targets) ? payload.targets : [];
    return rawTargets
      .map((entry, index) => {
        const target = targets.normalizeIntegrationTarget(entry?.target || entry);
        if (!target) return null;
        return {
          target,
          target_index: Number(entry?.target_index ?? index),
          target_count: Number(entry?.target_count ?? rawTargets.length),
          is_primary_target: entry?.is_primary_target === true,
          button_event: String(entry?.button_event || payload?.button_event || "").toLowerCase(),
        };
      })
      .filter(Boolean);
  }

  async function handleHueToggle(payload) {
    const target = targets.normalizeIntegrationTarget(payload?.target);
    if (!target || !state.connected) return;

    const bindingId = String(payload?.binding_id || "");
    const on = clamp01(payload?.value) > 0.5;
    const key = targets.targetKey(target.kind, target.id);
    const bri = on ? targets.savedBriForKey(key) : targets.savedBriForKey(key, stateByKey.get(key)?.bri || 254);

    rememberPowerState(target, on, bri);
    queueToggleWrite(target, on);

    if (bindingId) {
      await ctx.feedback.set(bindingId, on ? 1.0 : 0.0, "ToggleMute");
    }
    await syncAffectedFeedback(target, bindingId);
  }

  async function handleHuePowerAction(payload, entry) {
    const target = entry?.target || targets.normalizeIntegrationTarget(payload?.target);
    if (!target || !state.connected) return false;

    const buttonAction = normalizeHueButtonAction(target.button_action);
    if (buttonAction !== "turn_on" && buttonAction !== "turn_off") return false;

    const bindingId = String(payload?.binding_id || "");
    if (buttonEvent(payload, entry) === "release") {
      if (bindingId) {
        await ctx.feedback.set(bindingId, 0.0, "Volume", { silent: true, inputValue: 0.0 });
      }
      return true;
    }

    const key = targets.targetKey(target.kind, target.id);
    const on = buttonAction === "turn_on";
    const bri = on ? targets.savedBriForKey(key) : targets.savedBriForKey(key, stateByKey.get(key)?.bri || 254);
    const body = queuePowerActionWrite(target, buttonAction);
    if (!body) return false;

    rememberPowerState(target, on, bri);

    if (bindingId) {
      await ctx.feedback.set(bindingId, on ? 1.0 : 0.0, "Volume", { inputValue: 1.0 });
    }
    await syncAffectedFeedback(target, bindingId);
    return true;
  }

  async function handleHueVolumeTargets(payload, entries) {
    if (!state.connected || entries.length === 0) return;

    const bindingId = String(payload?.binding_id || "");
    const value = clamp01(payload?.value);

    for (const entry of entries) {
      const target = entry.target;
      const key = targets.targetKey(target.kind, target.id);
      const priorState = stateByKey.get(key);
      const nextBri = value <= 0 ? targets.savedBriForKey(key, priorState?.bri || 254) : volumeToHueBri(value);
      const forceWrite =
        value <= 0
          ? Boolean(priorState?.on)
          : !priorState?.on || Math.abs(clampHueBri(priorState?.bri) - nextBri) > 2;
      const on = value > 0;
      updateOptimisticState(target, { on, bri: nextBri });
      rememberIntentForTargetAndMembers(target, on ? { on, bri: nextBri } : { on });
      queueVolumeWrite(target, value, { force: forceWrite });
    }

    if (bindingId) {
      await ctx.feedback.set(bindingId, value, "Volume");
    }

    for (const entry of entries) {
      await syncAffectedFeedback(entry.target, bindingId);
    }
  }

  function captureTargetState(raw) {
    const target = targets.normalizeIntegrationTarget(raw);
    const current = target && stateByKey.get(targets.targetKey(target.kind, target.id));
    return state.connected && current ? { on: current.on, bri: current.bri } : null;
  }

  async function restoreTargetState(raw, saved) {
    const target = targets.normalizeIntegrationTarget(raw);
    if (!state.connected || !target || !stateByKey.has(targets.targetKey(target.kind, target.id)) || typeof saved.on !== "boolean" || !Number.isFinite(saved.bri)) return false;
    const bri = clampHueBri(saved.bri);
    updateOptimisticState(target, { on: saved.on, bri });
    rememberIntentForTargetAndMembers(target, { on: saved.on, bri });
    queueHueWrite(target.kind, target.id, { on: saved.on, bri, transitiontime: 0 }, { fanoutGroup: false });
    await syncAffectedFeedback(target);
    return true;
  }

  return { normalizeBatchTargets, handleHueToggle, handleHuePowerAction, handleHueVolumeTargets, captureTargetState, restoreTargetState };
}
