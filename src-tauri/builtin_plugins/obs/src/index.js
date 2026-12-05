import { registerConnectionTab } from "./connection_tab.js";
import { registerPluginIntegration } from "./integration.js";
import {
  createReconnectController,
  readPluginIcon,
  watchProfileSettings,
  applyAutoConnectSetting,
  readBindings,
  clearTimers,
} from "../../../plugin_sources/shared/runtime.js";
import { createActions } from "./actions.js";
import { createConnection } from "./connection.js";
import { createFeedback } from "./feedback.js";
import { createVolume } from "./volume.js";
import * as targets from "./targets.js";
import { createBindings } from "./bindings.js";
import {
  obsDisconnectedFeedbackUpdates,
  isOsdWindow,
  ui,
  setStatus,
} from "./protocol.js";
export { obsTestUtils } from "./protocol.js";

export async function activate(ctx) {
  const iconDataUrl = await readPluginIcon(ctx, "OBSLogo.png", "image/png");

  // OBS integration is only needed in the main window.
  if (isOsdWindow()) {
    ctx.registerIntegration({
      id: "obs",
      describeTarget: (target) => {
        const t = target?.Integration || target?.integration;
        const data = t?.data || {};
        if (t?.kind === "input") {
          return { label: data.input_name || "OBS Input", icon_data: iconDataUrl || null };
        }
        if (t?.kind === "scene") {
          return { label: data.scene_name || "OBS Scene", icon_data: iconDataUrl || null };
        }
        return { label: "OBS Studio", icon_data: iconDataUrl || null };
      },
      getTargetOptions: () => [],
      onBindingTriggeredBatch: async () => {},
      onBindingTriggered: async () => {},
    });
    return;
  }

  // Allow status changes to refresh the bindings list even if the Connections
  // tab UI was never opened.
  ui.invalidateBindingsUI = ctx.app?.invalidateBindingsUI;

  const state = {
    ws: null,
    connected: false,
    connecting: false,
    disposed: false,
    requestId: 1,
    inputList: [],
    sceneList: [],
    listRefreshTimer: null,
    knownVolumes: new Map(),
    knownMutes: new Map(),
    currentScene: null,
    audioInputs: new Set(),
    audioInputsReady: false,
    audioInputsDiscovering: false,
    bindings: [],
    bindingsByInputVolume: new Map(),
    bindingsByInputMute: new Map(),
    bindingsBySourceVisibility: new Map(),
    bindingsBySourceFilter: new Map(),
    volumeFlushTimer: null,
    volumeFlushInFlight: false,
    disconnectedFeedbackPromise: Promise.resolve(),
    autoConnect: true,
    manualConnectRequested: false,
    disconnectedByUser: false,
  };
  const reconnect = createReconnectController({
    state,
    hasConnection: () => Boolean(state.connected),
    connect: () => connection.connectOnce(),
    onFailure: () => setStatus(false, "Not connected", { disconnectedByUser: state.disconnectedByUser }),
  });
  const resetReconnectBackoff = reconnect.reset;

  const pending = new Map();

  // ui is module-scoped so setStatus() can access it.

  // inputName -> Set(bindingId)

  // sceneName\0sourceName -> Set(bindingId)
  // sourceName\0filterName -> Map(bindingId, action)
  const statefulActionFeedback = new Map(); // bindingId -> last latched value fallback
  const lastLocalWriteAt = new Map(); // inputName -> ms for volume writes
  const localMuteIntentByInput = new Map(); // inputName -> { muted, at }
  const localVolumeIntentByBinding = new Map(); // bindingId -> { value, at }
  const pendingVolumeWrites = new Map(); // inputName -> volume
  const lastSentVolumeByInput = new Map(); // inputName -> volume

  function publishConnectionState(nextConnected) {
    try {
      return Promise.resolve(ctx.integration?.setConnected?.("obs", Boolean(nextConnected)));
    } catch {
      return Promise.resolve();
    }
  }

  function queueDisconnectedFeedbackClear() {
    statefulActionFeedback.clear();
    state.disconnectedFeedbackPromise = state.disconnectedFeedbackPromise
      .catch(() => {})
      .then(async () => {
        if (state.connected) return;
        await publishConnectionState(false);
        if (state.connected) return;
        const updates = obsDisconnectedFeedbackUpdates(state.bindings);
        await Promise.allSettled(
          updates.map(({ bindingId, action }) =>
            ctx.feedback.set(bindingId, 0.0, action, {
              silent: true,
              forceHardwareFeedback: true,
            }),
          ),
        );
      });
    return state.disconnectedFeedbackPromise;
  }

  function clearPendingRequests(errorMessage = null) {
    for (const entry of pending.values()) {
      if (entry?.timer) clearTimeout(entry.timer);
      if (errorMessage && typeof entry?.reject === "function") {
        try {
          entry.reject(new Error(errorMessage));
        } catch {}
      }
    }
    pending.clear();
  }

  function closeSocketForDispose() {
    const current = state.ws;
    state.ws = null;
    if (!current) return;
    try {
      current.onopen = null;
      current.onmessage = null;
      current.onclose = null;
      current.onerror = null;
      current.close();
    } catch {}
  }

  function disposeObsRuntime() {
    state.disposed = true;
    state.connected = false;
    state.connecting = false;
    state.manualConnectRequested = false;
    clearTimers(state, ["listRefreshTimer", "volumeFlushTimer"]);
    closeSocketForDispose();
    clearPendingRequests("OBS plugin disposed");
    pendingVolumeWrites.clear();
    lastSentVolumeByInput.clear();
    state.knownVolumes.clear();
    state.knownMutes.clear();
    statefulActionFeedback.clear();
    lastLocalWriteAt.clear();
    localMuteIntentByInput.clear();
    localVolumeIntentByBinding.clear();
    bindings.resetAudioInputDiscovery();
    return queueDisconnectedFeedbackClear();
  }

  const bindings = createBindings({
    ctx,
    discoverAudioInputs: (...args) => connection.discoverAudioInputs(...args),
    queueDisconnectedFeedbackClear,
    refreshLists: (...args) => connection.refreshLists(...args),
    sourceVisibilityKey: targets.sourceVisibilityKey,
    state,
    syncAllFeedback: (...args) => feedback.syncAllFeedback(...args),
  });

  const volume = createVolume({
    ctx,
    lastLocalWriteAt,
    lastSentVolumeByInput,
    localVolumeIntentByBinding,
    pendingVolumeWrites,
    request: (...args) => connection.request(...args),
    state,
  });

  const feedback = createFeedback({
    ctx,
    iconDataUrl,
    request: (...args) => connection.request(...args),
    sourceVisibilityKey: targets.sourceVisibilityKey,
    state,
  });

  const connection = createConnection({
    clearPendingRequests,
    ctx,
    lastSentVolumeByInput,
    localMuteIntentByInput,
    bindings,
    pending,
    pendingVolumeWrites,
    publishConnectionState,
    queueDisconnectedFeedbackClear,
    volume,
    state,
    feedback,
  });

  const { handleObsBindingTrigger } = createActions({
    applyObsVolumeBatch: volume.applyObsVolumeBatch,
    feedback,
    ctx,
    localMuteIntentByInput,
    obsActionKind: targets.obsActionKind,
    request: connection.request,
    state,
    statefulActionFeedback,
  });

  ctx.lifecycle?.onDispose?.(disposeObsRuntime);

  function applyProfileSettings(settings) {
    applyAutoConnectSetting(settings, state, ui.autoConnectInput, state.connected, resetReconnectBackoff);
  }

  watchProfileSettings(ctx, state, applyProfileSettings);

  // Reconnect loop (auto-connect or manual connect)
  reconnect.run();

  registerPluginIntegration({
    volume,
    localMuteIntentByInput,
    ctx,
    connection,
    handleObsBindingTrigger,
    iconDataUrl,
    loadSourceFilterButtonActions: feedback.loadSourceFilterButtonActions,
    targets,
    pendingVolumeWrites,
    resetAudioInputDiscovery: bindings.resetAudioInputDiscovery,
    state,
  });

  // Bindings feed for two-way sync
  bindings.setBindings(readBindings(ctx));
  ctx.bindings?.onChanged?.((next) => {
    if (state.disposed) return;
    bindings.setBindings(next);
    feedback.syncAllFeedback({ silent: true }).catch(() => {});
  });

  // Connections panel tab
  registerConnectionTab({
    applyProfileSettings,
    connection,
    ctx,
    iconDataUrl,
    queueDisconnectedFeedbackClear,
    state,
  });
}
