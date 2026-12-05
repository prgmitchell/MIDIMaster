import { integrationTarget } from "../../../plugin_sources/shared/catalog.js";
import { createProfileState } from "./profile_state.js";
/** integration workflow. */
export function registerPluginIntegration({
  volume,
  localMuteIntentByInput,
  ctx,
  connection,
  handleObsBindingTrigger,
  iconDataUrl,
  loadSourceFilterButtonActions,
  targets,
  pendingVolumeWrites,
  resetAudioInputDiscovery,
  state,
}) {
  ctx.registerIntegration({
    id: "obs",
    ...createProfileState({ state, request: connection.request, flushVolumeWrites: volume.flushVolumeWrites,
      resetVolumeState: () => { volume.resetVolumeState?.(); localMuteIntentByInput?.clear(); },
    }),
    name: "OBS Studio",
    icon_data: iconDataUrl || null,
    buttonActions: [targets.momentaryAction("Trigger", "Volume"), targets.statefulAction("Toggle Mute", "ToggleMute")],
    describeTarget: (target) => {
      const t = target?.Integration || target?.integration;
      const data = t?.data || {};
      const icon_data =
        typeof data.icon_data === "string" && data.icon_data.trim() ? data.icon_data : iconDataUrl || null;

      let label = typeof data.label === "string" && data.label.trim() ? data.label : "";
      if (!label) {
        if (t?.kind === "input") label = String(data.input_name || "OBS Input");
        else if (t?.kind === "source") label = String(data.source_name || "Source");
        else if (t?.kind === "source_filter") {
          const sourceName = String(data.source_name || "Source");
          const filterName = String(data.filter_name || "Filter");
          label = `${sourceName} - ${filterName}`;
        } else if (t?.kind === "scene") label = String(data.scene_name || "OBS Scene");
        else if (t?.kind === "action") label = targets.titleCaseAction(data.action || "Action");
        else label = "OBS Studio";
      }

      return { label: String(label), icon_data, ghost: !state.connected };
    },
    getTargetOptions: async (ctx2 = null) => {
      if (!state.connected) return [];
      const listChanged = await connection.refreshLists();
      if (listChanged) {
        resetAudioInputDiscovery();
      }
      const controlType = ctx2 && typeof ctx2 === "object" ? ctx2.controlType : null;
      const nav = ctx2 && typeof ctx2 === "object" ? ctx2.nav : null;
      const opts = [];

      // Faders should only see volume-capable targets.
      if (controlType === "fader") {
        if (!state.audioInputsReady) {
          await connection.discoverAudioInputs();
        }
        for (const input of state.inputList) {
          const name = input?.inputName;
          if (!name) continue;
          if (state.audioInputsReady && !state.audioInputs.has(String(name))) {
            continue;
          }
          opts.push({
            label: String(name),
            icon_data: iconDataUrl || null,
            target: integrationTarget("obs", "input", { input_name: String(name) }),
          });
        }
        if (opts.length === 0) {
          return [
            {
              label: "No compatible targets found for this control.",
              kind: "placeholder",
              ghost: true,
              icon_data: iconDataUrl || null,
              category: "integrations",
              suppressUnavailableTag: true,
            },
          ];
        }
        return opts;
      }

      // Button navigation: Scenes -> Scene Items
      if (nav && nav.screen === "scene" && nav.sceneName) {
        const sceneName = String(nav.sceneName);

        opts.push({
          label: String(sceneName),
          icon_data: iconDataUrl || null,
          target: targets.makeSceneTarget(sceneName),
          buttonActions: [targets.momentaryAction("Switch Scene", "Volume")],
        });

        // Fetch scene items live so the list matches OBS state.
        // This is only used during target selection, so latency is OK.
        try {
          const list = await connection.request("GetSceneItemList", { sceneName });
          const items = Array.isArray(list.sceneItems) ? list.sceneItems : [];
          for (const item of items) {
            const sourceName = item?.sourceName;
            if (!sourceName) continue;
            const buttonActions = [
              targets.statefulAction("Toggle Visibility", "ToggleMute"),
              ...(await loadSourceFilterButtonActions(sourceName)),
            ];
            opts.push({
              label: String(sourceName),
              icon_data: iconDataUrl || null,
              target: targets.makeSourceToggleTarget(sceneName, sourceName),
              buttonActions,
            });
          }
        } catch {
          // ignore
        }

        return opts;
      }

      opts.push({ kind: "divider", label: "Actions" });

      for (const [action, label] of Object.entries(targets.actionLabels)) {
        opts.push({
          label,
          icon_data: iconDataUrl || null,
          target: targets.makeActionTarget(action),
          buttonActions: [{ label, value: "Volume", behavior: targets.obsActionKind(action) }],
        });
      }

      opts.push({ kind: "divider", label: "Scenes" });

      // Scenes as a navigation list
      for (const scene of state.sceneList) {
        const name = scene?.sceneName;
        if (!name) continue;
        opts.push({
          label: String(name),
          icon_data: iconDataUrl || null,
          nav: { screen: "scene", sceneName: String(name) },
        });
      }

      opts.push({ kind: "divider", label: "Sources" });

      // Inputs
      for (const input of state.inputList) {
        const name = input?.inputName;
        if (!name) continue;
        opts.push({
          label: String(name),
          icon_data: iconDataUrl || null,
          target: integrationTarget("obs", "input", { input_name: String(name) }),
          buttonActions: [
            targets.statefulAction("Toggle Mute", "ToggleMute"),
            ...(await loadSourceFilterButtonActions(name)),
          ],
        });
      }

      return opts;
    },
    onBindingTriggeredBatch: async (payload) => {
      if (!state.connected) return;
      if (payload?.action !== "Volume") return;
      try {
        const batchTargets = volume.normalizeBatchTargets(payload);
        const inputTargets = batchTargets.filter((entry) => entry.target?.kind === "input");
        const otherTargets = batchTargets.filter((entry) => entry.target?.kind !== "input");
        if (inputTargets.length > 0) {
          volume.applyObsVolumeBatch(payload, inputTargets);
        }
        for (const entry of otherTargets) {
          await handleObsBindingTrigger({ ...payload, ...entry });
        }
      } catch {
        pendingVolumeWrites.clear();
      }
    },
    onBindingTriggered: async (payload) => {
      try {
        await handleObsBindingTrigger(payload);
      } catch (e) {
        // ignore
        pendingVolumeWrites.clear();
      }
    },
  });
}
