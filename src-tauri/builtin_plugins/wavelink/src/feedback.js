import { createFeedbackQueue } from "./feedback_queue.js";
import {
  ui,
  clamp01,
  boolFromUnknown,
  pickFirstString,
  outputDeviceMatchesMainOutput,
  outputDeviceId,
  outputId,
  nextMainOutputDevice,
  normalizeEndpoint,
  shouldSyncMuteFeedback,
} from "./protocol.js";

/** feedback workflow. */
export function createFeedback({
  ctx,
  meters,
  primaryFeedbackIntentByBinding,
  requestJsonRpc,
  volume,
  sendJsonRpc,
  state,
}) {
  const feedbackQueue = createFeedbackQueue({ ctx, state, reconcile: syncFeedbackDomains });
  let indexedBindings = null;
  let bindingsByDomain = new Map();

  function feedbackDomain(target) {
    if (target.kind === "main_output_device" || target.kind === "main_output_cycle") return "outputs";
    if (target.kind === "mix" || (target.kind === "endpoint" && !target.data?.identifier)) return "mixes";
    return "channels";
  }

  function bindingDomains() {
    if (indexedBindings === state.bindings) return bindingsByDomain;
    indexedBindings = state.bindings;
    bindingsByDomain = new Map();
    let order = 0;
    for (const binding of state.bindings || []) {
      const target = integrationFromBindingTarget(binding?.target);
      if (target?.integration_id !== "wavelink") continue;
      const domain = feedbackDomain(target);
      if (!bindingsByDomain.has(domain)) bindingsByDomain.set(domain, []);
      bindingsByDomain.get(domain).push({ binding, target, order: order++ });
    }
    return bindingsByDomain;
  }

  function setBindings(next) {
    state.bindings = Array.isArray(next) ? next : [];
    indexedBindings = null;
    feedbackQueue.invalidate();
  }

  function formatApplicationInfo() {
    if (!state.applicationInfo || typeof state.applicationInfo !== "object") {
      return "Wave Link app info unavailable.";
    }
    const name = String(state.applicationInfo.name || "Wave Link");
    const version = String(state.applicationInfo.version || "").trim();
    const build = state.applicationInfo.build != null ? String(state.applicationInfo.build) : "";
    const os = String(state.applicationInfo.operatingSystem || "").trim();
    const revision =
      state.applicationInfo.interfaceRevision != null ? String(state.applicationInfo.interfaceRevision) : "";
    const parts = [];
    if (version) parts.push(`v${version}`);
    if (build) parts.push(`build ${build}`);
    if (revision) parts.push(`API ${revision}`);
    if (os) parts.push(os);
    return `${name}${parts.length ? ` (${parts.join(", ")})` : ""}`;
  }

  function updateAppInfoUi() {
    if (ui.appInfoText) {
      ui.appInfoText.textContent = formatApplicationInfo();
    }
  }

  function integrationFromBindingTarget(target) {
    if (!target || typeof target !== "object") return null;
    const t = target.Integration || target.integration;
    if (t && typeof t === "object" && t.integration_id) return t;
    return null;
  }

  async function syncOfflineFeedback() {
    meters?.disconnected();
    feedbackQueue.invalidate();
    // If Wave Link is disconnected, drive bound controls to 0.
    // This keeps motor faders from staying at a stale value.
    if (state.offlineFeedbackSent) return;

    const current = state.bindings;
    if (!Array.isArray(current) || current.length === 0) {
      state.offlineFeedbackSent = true;
      return;
    }

    for (const b of current) {
      const t = integrationFromBindingTarget(b?.target);
      if (!t || t.integration_id !== "wavelink") continue;
      const action = b?.action || "Volume";
      try {
        if (action === "Volume") {
          await ctx.feedback.set(b.id, 0.0, "Volume", { silent: true });
        } else if (action === "ToggleMute" || action === "ToggleEffect" || action === "SetMainOutputDevice") {
          await ctx.feedback.set(b.id, 0.0, action, { silent: true });
        }
      } catch {
        // ignore
      }
    }

    state.offlineFeedbackSent = true;
  }

  function levelOf(item) {
    if (!item || typeof item !== "object") return null;
    const value = Number(item.level ?? item.volume ?? item.value);
    return Number.isFinite(value) ? clamp01(value) : null;
  }

  function mutedOf(item) {
    if (typeof item?.isMuted === "boolean") return item.isMuted;
    if (typeof item?.muted === "boolean") return item.muted;
    return null;
  }

  function getMixEntry(ch, mixerId) {
    const list = ch?.mixes;
    if (!Array.isArray(list)) return null;
    return list.find((m) => m && String(m.id) === String(mixerId)) || null;
  }

  function feedbackItem(kind, data, mixes, channels) {
    let { identifier, mixer_id } = data;
    if (kind === "endpoint") {
      identifier = identifier || "";
      mixer_id = mixer_id || "";
      kind = !identifier ? "mix" : mixer_id ? "channel_mix" : "channel";
    }
    if (kind === "mix") return mixes.get(String(mixer_id));
    const channel = channels.get(String(identifier));
    if (kind === "channel") return channel;
    if (kind === "channel_mix") return getMixEntry(channel, mixer_id);
    return null;
  }

  function normalizeEffectState(raw) {
    if (!raw || typeof raw !== "object") return null;
    const directKeys = ["isEnabled", "enabled", "isActive", "active", "on"];
    for (const key of directKeys) {
      const value = boolFromUnknown(raw[key]);
      if (value != null) return { enabled: value, key, inverted: false };
    }
    const invertedKeys = ["isBypassed", "bypassed", "disabled", "isDisabled"];
    for (const key of invertedKeys) {
      const value = boolFromUnknown(raw[key]);
      if (value != null) return { enabled: !value, key, inverted: true };
    }
    return null;
  }

  function channelEffectCollections(ch) {
    if (!ch || typeof ch !== "object") return [];
    const fields = [
      "effects",
      "audioEffects",
      "audio_effects",
      "channelEffects",
      "channel_effects",
      "plugins",
      "filters",
      "vstEffects",
      "vst_effects",
    ];
    return fields.filter((field) => Array.isArray(ch[field])).map((field) => ({ field, items: ch[field] }));
  }

  function getChannelEffects(ch) {
    const out = [];
    for (const collection of channelEffectCollections(ch)) {
      for (const raw of collection.items) {
        if (!raw || typeof raw !== "object") continue;
        const state = normalizeEffectState(raw);
        if (!state) continue;
        const id = pickFirstString(raw, [
          "id",
          "identifier",
          "effect_id",
          "effectId",
          "plugin_id",
          "pluginId",
          "uuid",
          "name",
        ]);
        if (!id) continue;
        out.push({
          id,
          name: pickFirstString(raw, ["name", "displayName", "display_name", "title"]) || id,
          enabled: state.enabled,
          enabled_key: state.key,
          enabled_inverted: state.inverted,
          collection_field: collection.field,
        });
      }
    }
    return out;
  }

  function findChannelById(channelId) {
    return Array.isArray(state.channels)
      ? state.channels.find((c) => c && String(c.id) === String(channelId)) || null
      : null;
  }

  function findEffectState(data) {
    const ch = findChannelById(data.identifier || data.channel_id);
    if (!ch) return null;
    if (data.effect_id) {
      return getChannelEffects(ch).find((effect) => String(effect.id) === String(data.effect_id)) || null;
    }
    return null;
  }

  function targetIsMainOutputDevice(data) {
    return outputDeviceMatchesMainOutput(data, state.outputDevicesState?.mainOutput);
  }

  async function setChannelEffectEnabled(data, enabled) {
    const channelId = String(data.identifier || data.channel_id || "");
    const effectId = String(data.effect_id || "");
    if (!channelId || !effectId) return false;
    const collectionField = String(data.collection_field || "effects");
    const enabledKey = String(data.enabled_key || "isEnabled");
    const inverted = Boolean(data.enabled_inverted);
    const entry = {
      id: effectId,
      [enabledKey]: inverted ? !enabled : enabled,
    };
    await sendJsonRpc("setChannel", { id: channelId, [collectionField]: [entry] }, 401);
    volume.scheduleChannelsRefresh();
    return true;
  }

  async function setMainOutputDevice(data) {
    const deviceId = outputDeviceId(data);
    const nextOutputId = outputId(data) || deviceId;
    if (!deviceId || !nextOutputId) return false;
    const response = await requestJsonRpc("setOutputDevice", {
      mainOutput: {
        outputDeviceId: deviceId,
        outputId: nextOutputId,
      },
    });
    if (response?.ok) {
      state.outputDevicesState = {
        ...state.outputDevicesState,
        mainOutput: { outputDeviceId: deviceId, outputId: nextOutputId },
      };
      volume.scheduleOutputDevicesRefresh();
      return true;
    }
    const message = response?.error?.message || (response?.timeout ? "timed out" : "unknown error");
    throw new Error(`Wave Link rejected main output change: ${String(message)}`);
  }

  async function cycleMainOutputDevice() {
    const nextDevice = nextMainOutputDevice(state.outputDevicesState);
    if (!nextDevice) return false;
    return setMainOutputDevice(nextDevice);
  }

  async function syncFeedbackDomains(domains, { send, forget, isCurrent }) {
    const indexed = bindingDomains();
    const current = Array.from(domains).flatMap((domain) => indexed.get(domain) || []);
    if (domains.size > 1) current.sort((a, b) => a.order - b.order);
    const indexById = (items) => {
      const result = new Map();
      for (const item of items) {
        if (item && !result.has(String(item.id))) result.set(String(item.id), item);
      }
      return result;
    };
    const mixes = indexById(state.mixes);
    const channels = indexById(state.channels);
    for (const { binding: b, target: t } of current) {
      if (!isCurrent()) return;
      const action = b?.action || "Volume";
      const data = t.data || {};

      try {
        if (action === "Volume") {
          const value = levelOf(feedbackItem(t.kind, data, mixes, channels));
          if (value != null) {
            const intent = primaryFeedbackIntentByBinding.get(b.id);
            const endpoint = normalizeEndpoint({ Integration: t });
            const ignoreStaleVolume =
              volume.shouldIgnoreStaleLocalVolume(endpoint, value) ||
              volume.shouldIgnoreStaleFeedbackIntent(intent, endpoint, value);
            if (!ignoreStaleVolume) {
              if (intent) {
                primaryFeedbackIntentByBinding.delete(b.id);
              }
              await send(b.id, value, "Volume");
            } else {
              forget(b.id, "Volume");
            }
          }
        }

        if (shouldSyncMuteFeedback(action)) {
          const muted = mutedOf(feedbackItem(t.kind, data, mixes, channels));
          if (typeof muted === "boolean") {
            await send(b.id, muted ? 1.0 : 0.0, "ToggleMute");
          }
        } else if (action === "ToggleEffect") {
          const state = findEffectState(data);
          if (state && typeof state.enabled === "boolean") {
            await send(b.id, state.enabled ? 1.0 : 0.0, action);
          }
        } else if (action === "SetMainOutputDevice" && t.kind === "main_output_device") {
          await send(b.id, targetIsMainOutputDevice(data) ? 1.0 : 0.0, action);
        } else if (action === "SetMainOutputDevice" && t.kind === "main_output_cycle") {
          await send(b.id, 0.0, action);
        }
      } catch {
        // ignore
      }
    }
  }

  return {
    setBindings,
    updateAppInfoUi,
    syncOfflineFeedback,
    getChannelEffects,
    setChannelEffectEnabled,
    setMainOutputDevice,
    cycleMainOutputDevice,
    syncAllFeedback: feedbackQueue.sync,
    invalidateFeedback: feedbackQueue.invalidate,
  };
}
