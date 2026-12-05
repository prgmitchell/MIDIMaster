import { createMeters } from "./meters.js";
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
import { createConnection } from "./connection.js";
import { createFeedback } from "./feedback.js";
import { createVolume } from "./volume.js";
import {
  ui,
  setStatus,
} from "./protocol.js";
export { wavelinkTestUtils } from "./protocol.js";

export async function activate(ctx) {
  const iconDataUrl = await readPluginIcon(ctx, "WaveLinkLogo.png", "image/png");

  // Allow status changes to refresh the bindings list even if the Connections
  // tab UI was never opened.
  ui.invalidateBindingsUI = ctx.app?.invalidateBindingsUI;
  const state = {
    wsId: null,
    connectedPort: null,
    connecting: false,
    wasConnected: false,
    offlineFeedbackSent: false,
    disposed: false,
    autoConnect: true,
    manualConnectRequested: false,
    disconnectedByUser: false,
    applicationInfo: null,
    mixes: [],
    channels: [],
    sounds: new Map(),
    outputDevicesState: { mainOutput: null, outputDevices: [] },
    bindings: [],
    volumeFlushTimer: null,
    volumeFlushInFlight: false,
    channelsRefreshTimer: null,
    mixesRefreshTimer: null,
    postLocalWriteRefreshTimer: null,
  };
  const reconnect = createReconnectController({
    state,
    hasConnection: () => Boolean(state.wsId),
    connect: () => connection.connectOnce(),
  });
  const resetReconnectBackoff = reconnect.reset;

  function applyProfileSettings(settings) {
    applyAutoConnectSetting(settings, state, ui.autoConnectInput, state.wsId, resetReconnectBackoff);
  }

  watchProfileSettings(ctx, state, applyProfileSettings);

  const pendingVolumeWrites = new Map();
  const lastSentVolumeByEndpoint = new Map();

  const primaryFeedbackIntentByBinding = new Map(); // binding_id -> { value, at, source, endpoint_key }
  const localVolumeIntentByEndpoint = new Map(); // endpoint_key -> { value, at, source, endpoint_key }
  const pendingAppInfoByWsId = new Map();
  const pendingRpcById = new Map();

  function resetDisconnectedFeedback({ keepOutputs = false, disconnectedByUser = false } = {}) {
    state.mixes = [];
    state.channels = [];
    state.sounds.clear();
    if (!keepOutputs) state.outputDevicesState = { mainOutput: null, outputDevices: [] };
    localVolumeIntentByEndpoint.clear();
    state.offlineFeedbackSent = false;
    feedback.syncOfflineFeedback().catch(() => {});
    state.wasConnected = false;
    setStatus(false, "Disconnected", { disconnectedByUser });
  }

  async function disposeWaveLinkRuntime() {
    try { await meters.dispose(); }
    catch (error) { console.warn("Wave Link meter cleanup failed", error); }
    state.disposed = true;
    state.connecting = false;
    state.manualConnectRequested = false;
    clearTimers(state, ["volumeFlushTimer", "channelsRefreshTimer", "mixesRefreshTimer", "postLocalWriteRefreshTimer"]);
    connection.clearAllPendingAppInfo();
    connection.clearAllPendingRpc();
    const currentWsId = state.wsId;
    state.wsId = null;
    state.connectedPort = null;
    if (currentWsId) {
      ctx.ws.close(currentWsId).catch(() => {});
    }
    pendingVolumeWrites.clear();
    lastSentVolumeByEndpoint.clear();
    primaryFeedbackIntentByBinding.clear();
    localVolumeIntentByEndpoint.clear();
    state.mixes = [];
    state.channels = [];
    state.sounds.clear();
    state.outputDevicesState = { mainOutput: null, outputDevices: [] };
    pendingAppInfoByWsId.clear();
    pendingRpcById.clear();
  }

  const meters = createMeters({ ctx, state, requestJsonRpc: (...args) => connection.requestJsonRpc(...args) });

  const volume = createVolume({
    lastSentVolumeByEndpoint,
    localVolumeIntentByEndpoint,
    pendingVolumeWrites,
    requestFullState: (...args) => connection.requestFullState(...args),
    sendJsonRpc: (...args) => connection.sendJsonRpc(...args),
    state,
    resetDisconnectedFeedback,
  });

  const feedback = createFeedback({
    ctx,
    meters,
    primaryFeedbackIntentByBinding,
    requestJsonRpc: (...args) => connection.requestJsonRpc(...args),
    volume,
    sendJsonRpc: (...args) => connection.sendJsonRpc(...args),
    state,
  });

  const connection = createConnection({
    ctx,
    meters,
    iconDataUrl,
    feedback,
    pendingAppInfoByWsId,
    pendingRpcById,
    volume,
    state,
  });

  ctx.lifecycle?.onDispose?.(disposeWaveLinkRuntime);

  // Track close events
  ctx.tauri.listen("ws_closed", (event) => {
    if (state.disposed) return;
    let payload = event?.payload;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        payload = null;
      }
    }
    const closedId = payload?.id;
    if (state.wsId && closedId === state.wsId) {
      connection.clearPendingAppInfo(closedId);
      state.wsId = null;
      meters.disconnected();
      state.connectedPort = null;
      state.connecting = false;
      pendingVolumeWrites.clear();
      resetDisconnectedFeedback();
    }
  });

  // Connections panel tab
  registerConnectionTab({
    applyProfileSettings,
    resetDisconnectedFeedback,
    connection,
    ctx,
    iconDataUrl,
    pendingVolumeWrites,
    state,
    feedback,
  });

  // Background reconnect loop
  reconnect.run();

  registerPluginIntegration({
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
  });

  feedback.setBindings(readBindings(ctx));
  ctx.bindings?.onChanged?.((next) => {
    if (state.disposed) return;
    feedback.setBindings(next);
    feedback.syncAllFeedback().catch(() => {});
  });
}
