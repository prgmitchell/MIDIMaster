import { createWaveLinkCatalog } from "./catalog.js";
import { buttonEvent } from "../../../plugin_sources/shared/runtime.js";
import {
  MAIN_OUTPUT_CYCLE_LABEL,
  normalizeEndpoint,
  lastStatus,
  clamp01,
} from "./protocol.js";
import { createWaveLinkSolo } from "./solo.js";
import { createProfileState } from "./profile_state.js";

/** integration workflow. */
export function registerPluginIntegration({
  resetDisconnectedFeedback,
  volume,
  ctx,
  feedback,
  connection,
  iconDataUrl,
  localVolumeIntentByEndpoint,
  pendingVolumeWrites,
  primaryFeedbackIntentByBinding,
  state,
}) {
  ctx.registerIntegration({
    id: "wavelink",
    name: "Wave Link",
    icon_data: iconDataUrl || null,
    buttonActions: [{ label: "Toggle Mute", value: "ToggleMute" }],
    createSoloPlan: createWaveLinkSolo({ state, requestJsonRpc: connection.requestJsonRpc }),
    ...createProfileState({
      state,
      requestJsonRpc: connection.requestJsonRpc,
      flushVolumeWrites: volume.flushVolumeWrites,
      getChannelEffects: feedback.getChannelEffects,
      setChannelEffectEnabled: feedback.setChannelEffectEnabled,
      onVolumeRestored(endpoint) {
        volume.clearLastSentVolumes();
        localVolumeIntentByEndpoint.clear();
        primaryFeedbackIntentByBinding.clear();
        // Wave Link can acknowledge a restore without a change notification.
        // Read back the applied levels through the same batched path as a live edit.
        feedback.invalidateFeedback({ retryInterrupted: true });
        if (endpoint.identifier) volume.scheduleChannelsRefresh();
        else volume.scheduleMixesRefresh();
      },
    }),
    describeTarget: (target) => {
      const t = target?.Integration || target?.integration;
      const data = t?.data || {};
      if (t?.integration_id !== "wavelink") {
        return { label: "Wave Link", icon_data: iconDataUrl || null };
      }

      const icon_data =
        typeof data.icon_data === "string" && data.icon_data.trim() ? data.icon_data : iconDataUrl || null;

      let label = typeof data.label === "string" && data.label.trim() ? data.label : "";

      // If we previously stored a status suffix in label, strip it.
      if (label.endsWith(" (Unavailable)")) label = label.slice(0, -" (Unavailable)".length);
      if (label.endsWith(" (Connecting...)")) label = label.slice(0, -" (Connecting...)".length);
      if (label.endsWith(" (Disconnected)")) label = label.slice(0, -" (Disconnected)".length);

      if (t.kind === "sound") {
        return {
          label: state.sounds.get(data.sound_id) || label || "Wave Link Sound",
          icon_data,
          ghost: !state.wsId || !state.sounds.has(data.sound_id),
        };
      }

      if (t.kind === "channel_mix") {
        const channelName = String(data.channel_name || data.name || data.identifier || "").trim();
        const mixName = String(data.mix_name || data.mixer_name || data.mixer_id || "").trim();
        if (channelName && mixName && (!label || !label.includes("("))) {
          label = `${channelName} (${mixName})`;
        }
      } else if (t.kind === "channel_effect") {
        const channelName = String(data.channel_name || data.identifier || "").trim();
        const effectName = String(data.effect_name || data.effect_id || "").trim();
        if (channelName && effectName && (!label || !label.includes(":"))) {
          label = `${channelName}: ${effectName}`;
        }
      } else if (t.kind === "main_output_device") {
        const deviceName = String(
          data.output_device_name || data.name || data.output_device_id || "",
        ).trim();
        if (deviceName && !label) {
          label = `Main Output: ${deviceName}`;
        }
      } else if (t.kind === "main_output_cycle") {
        if (!label) {
          label = MAIN_OUTPUT_CYCLE_LABEL;
        }
      }

      // Back-compat: reconstruct label if older targets didn't store it.
      if (!label) {
        if (t.kind === "mix") {
          label = String(data.mix_name || data.mixer_name || data.mixer_id || "Wave Link");
        } else if (t.kind === "channel") {
          label = String(data.channel_name || data.name || data.identifier || "Wave Link");
        } else if (t.kind === "channel_mix") {
          const ch = data.channel_name || data.identifier;
          const mix = data.mix_name || data.mixer_id;
          label = ch && mix ? `${ch} (${mix})` : "Wave Link";
        } else if (t.kind === "channel_effect") {
          const ch = data.channel_name || data.identifier;
          const effect = data.effect_name || data.effect_id;
          label = ch && effect ? `${ch}: ${effect}` : "Wave Link Effect";
        } else if (t.kind === "main_output_device") {
          const deviceName = data.output_device_name || data.name || data.output_device_id;
          label = deviceName ? `Main Output: ${deviceName}` : "Wave Link Main Output";
        } else if (t.kind === "main_output_cycle") {
          label = MAIN_OUTPUT_CYCLE_LABEL;
        } else {
          const endpoint = normalizeEndpoint(target);
          const fromCache = connection.describeFromCache(endpoint);
          if (fromCache?.label) label = String(fromCache.label);
          else label = "Wave Link";
        }
      }

      const isConnected = Boolean(state.wsId) && Boolean(lastStatus.connected);
      return { label: String(label), icon_data, ghost: !isConnected };
    },
    getTargetOptions: createWaveLinkCatalog(state, iconDataUrl, feedback.getChannelEffects),
    onBindingTriggered: async (payload) => {
      // Local actions may change native/optimistic feedback before the next
      // state response, including momentary press/release feedback.
      feedback.invalidateFeedback({ retryInterrupted: true });
      const bindingId = payload?.binding_id;
      const action = payload?.action;
      const value = payload?.value;
      const source = String(payload?.source || "");
      const isPrimaryTarget = payload?.is_primary_target !== false;
      const targetIndex = Number(payload?.target_index ?? 0);
      const targetCount = Number(payload?.target_count ?? 1);
      const target = payload?.target || {};
      const targetData = target?.data || {};
      if (target.kind === "sound") {
        if (action !== "Volume" || !state.wsId) return;
        const pressed = buttonEvent(payload, payload.targets?.[targetIndex]) === "press";
        if (pressed && !state.sounds.has(targetData.sound_id)) return;
        const inputValue = pressed ? 1 : 0;
        const [response] = await Promise.all([
          pressed ? connection.requestJsonRpc("triggerSound", { id: targetData.sound_id }) : null,
          bindingId && isPrimaryTarget && ctx.feedback.set(bindingId, inputValue, action, { inputValue }),
        ]);
        if (pressed && !response?.ok) {
          throw new Error(response?.error?.message || "Wave Link could not trigger the sound");
        }
        return;
      }
      if (action === "ToggleEffect") {
        const enabled = clamp01(value) > 0.5;
        if (!state.wsId) return;
        try {
          const applied = await feedback.setChannelEffectEnabled(targetData, enabled);
          if (applied && bindingId && isPrimaryTarget) {
            await ctx.feedback.set(bindingId, enabled ? 1.0 : 0.0, action);
          }
        } catch {
          state.wsId = null;
          state.connectedPort = null;
          pendingVolumeWrites.clear();
          resetDisconnectedFeedback({ keepOutputs: true });
        }
        return;
      }
      if (action === "SetMainOutputDevice") {
        if (!state.wsId) return;
        try {
          const applied =
            target?.kind === "main_output_cycle"
              ? await feedback.cycleMainOutputDevice()
              : await feedback.setMainOutputDevice(targetData);
          if (applied && bindingId && isPrimaryTarget) {
            await ctx.feedback.set(bindingId, 1.0, action);
          }
        } catch {
          state.wsId = null;
          state.connectedPort = null;
          pendingVolumeWrites.clear();
          resetDisconnectedFeedback();
        }
        return;
      }
      const endpoint = normalizeEndpoint({ Integration: payload?.target });
      if (!endpoint) return;

      const level = clamp01(value);
      try {
        if (action === "Volume") {
          // Update UI/OSD and internal state immediately (optimistic), then coalesce
          // websocket writes to keep rapid fader motion smooth.
          // Latch user intent so background sync doesn't snap the motorized fader
          // back to stale levels right after release.
          volume.rememberLocalVolumeIntent(endpoint, level, source);
          if (bindingId && isPrimaryTarget) {
            primaryFeedbackIntentByBinding.set(bindingId, {
              value: level,
              at: Date.now(),
              source,
              endpoint_key: volume.endpointKey(endpoint),
            });
          }

          if (!state.wsId) {
            return;
          }

          volume.queueVolumeWrite(endpoint, level);
          // For multi-target bindings, Rust emits one event per target in order.
          // Flush immediately after the last target event for the current tick so
          // grouped targets update in real time while preserving anti-jitter logic.
          if (Number.isFinite(targetCount) && targetCount > 1 && targetIndex >= targetCount - 1) {
            volume.flushVolumeWrites().catch(() => {});
          }
          return;
        } else if (action === "ToggleMute") {
          const muted = level > 0.5;
          if (!state.wsId) {
            return;
          }
          if (!endpoint.identifier) {
            await connection.sendJsonRpc("setMix", { id: endpoint.mixer_id, isMuted: muted }, 202);
          } else if (!endpoint.mixer_id) {
            await connection.sendJsonRpc("setChannel", { id: endpoint.identifier, isMuted: muted }, 102);
          } else {
            await connection.sendJsonRpc(
              "setChannel",
              { id: endpoint.identifier, mixes: [{ id: endpoint.mixer_id, isMuted: muted }] },
              102,
            );
          }
        }

        if (bindingId && isPrimaryTarget && action !== "Volume") {
          await ctx.feedback.set(
            bindingId,
            action === "ToggleMute" ? (level > 0.5 ? 1.0 : 0.0) : level,
            action,
          );
        }
      } catch (e) {
        // If send failed, force reconnect.
        state.wsId = null;
        state.connectedPort = null;
        pendingVolumeWrites.clear();
        resetDisconnectedFeedback();
      }
    },
  });
}
