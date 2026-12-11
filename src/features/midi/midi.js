import { createUiLifetime } from "../../app/ui_lifetime.js";
import { createConnect } from "./controllers/connect.js";
import { renderLearnPanel } from "../ui/learn_panel.js";
import { createAvailability } from "./controllers/availability.js";
import { createConnection } from "./controllers/connection.js";
import { createInventory } from "./controllers/inventory.js";
import { createRouteEditor } from "./controllers/route_editor.js";
import { createDeviceOptions } from "./controllers/device_options.js";
import { createRoutePopover } from "./controllers/route_popover.js";
import { createRouteState } from "./controllers/route_state.js";

import { createMidiRouteDraftController } from "./device_preferences.js";
import { createMidiRoutePolicy } from "./route_policy.js";
import { createSessionRefreshScheduler } from "./session_refresh_scheduler.js";

function routeDeviceLabel(route, kind) {
  if (!route) return "";
  if (kind === "input") {
    return route.inputDeviceName || route.inputDeviceId || "";
  }
  return route.outputDeviceName || route.outputDeviceId || "";
}

export function resolveMidiDeviceStatusPresentation({
  routes,
  kind,
  loading = false,
  translate = (key) => key,
} = {}) {
  const activeRoutes = (Array.isArray(routes) ? routes : []).filter((route) => route?.enabled !== false);
  const first = activeRoutes[0] || null;
  const isLoading = Boolean(loading && !first);
  const label = isLoading
    ? translate("midi.loadingDevices")
    : first
      ? routeDeviceLabel(first, kind)
      : translate("midi.noActiveDevice");
  const additionalDevices = activeRoutes
    .slice(1)
    .map((route) => routeDeviceLabel(route, kind))
    .filter(Boolean);
  return {
    activeRoutes,
    isLoading,
    label,
    additionalDevices,
    title: isLoading
      ? translate("midi.loadingDevices")
      : activeRoutes.length > 0
        ? activeRoutes
            .map((route) => routeDeviceLabel(route, kind))
            .filter(Boolean)
            .join(", ")
        : translate("midi.noActiveDevice"),
  };
}

export function createMidiFeature({
  invoke,
  dom,
  showMain,
  refreshSessions,
  onConnected,
  onDisconnected,
  addBindingFromLearn,
  getSavedMidiDeviceIds,
  onProfileDeviceSelected,
  onDeviceInventoryChanged,
  i18n,
  reconcileMidiRoutes,
  canReconcileMidi = () => true,
}) {
  if (typeof invoke !== "function") {
    throw new Error("createMidiFeature: invoke is required");
  }
  const lifetime = createUiLifetime();
  const elements = dom && typeof dom === "object" ? dom : {};
  const t = (key, params = {}) =>
    i18n && typeof i18n.t === "function" ? i18n.t(key, params) : String(key || "");
  const MIDI_ENUM_MIN_INTERVAL_MS = 5000;
  const MIDI_AVAILABILITY_DISCONNECTED_INTERVAL_MS = 3000;
  const MIDI_AVAILABILITY_CONNECTED_INTERVAL_MS = 10000;
  const MIDI_AUTO_REFRESH_INTERVAL_MS = 3000;
  const MIDI_OUTPUT_ENUM_DELAY_MS = 250;
  const LEARN_POLL_MS = 50;

  const discovery = {
    disposed: false,
    autoRefreshTimer: null,
    availabilityTimer: null,
    availabilityCheckInFlight: false,
    deviceRefreshInFlight: null,
    lastDeviceRefreshAt: 0,
    lastDeviceSnapshot: { inputs: [], outputs: [] },
    lastDeviceInventorySignature: "",
    initialDeviceLoadPending: true,
  };
  const learning = {
    session: null,
  };

  let uiBound = false;

  const connection = {
    suspendProfileAutoReconnect: false,
    waitingForStartupDevice: false,
    applyInFlight: false,
    queuedApply: null,
    connectedInputId: "",
    connectedOutputId: "",
    connectedInputName: "",
    connectedOutputName: "",
    connectedRoutes: [],
    currentProfilePreference: null,
  };

  const routeEditor = createMidiRouteDraftController();
  const routeView = {
    routeEditorApplyInFlight: false,
    inputStatusEl: null,
    inputStatusDisplayEl: null,
    outputStatusEl: null,
    outputStatusDisplayEl: null,
    outputRouteShellEl: null,
    routesButtonEl: null,
    routesPopoverEl: null,
    deviceDocClickBound: false,
  };

  const routePolicy = createMidiRoutePolicy();
  const { start: startSessionRefresh, stop: stopSessionRefresh } = createSessionRefreshScheduler();

  function openLearnPanel(message) {
    renderLearnPanel(elements, t, { message: message || undefined });
    elements.learnPanel?.classList.remove("hidden");
  }

  function closeLearnPanel() {
    elements.learnPanel?.classList.add("hidden");
    renderLearnPanel(elements, t);
  }

  function cancelLearnPanel() {
    learning.session?.cancel();
    learning.session = null;
    closeLearnPanel();
  }

  function bindUi() {
    if (uiBound) return;
    uiBound = true;
    availability.startAvailabilityMonitor();
    popover.ensureDeviceDropdowns();
    popover.renderDeviceDropdowns();
    lifetime.listen(elements.learnPanel, "click", (event) => {
      if (event.target === elements.learnPanel) {
        cancelLearnPanel();
      }
    });
    lifetime.listen(elements.learnPanelClose, "click", cancelLearnPanel);

    lifetime.listen(elements.bindingAddFooterButton, "click", () => {
      midiActions.startLearnBinding();
    });
    lifetime.listen(window, "midimaster:locale-changed", () => {
      popover.renderDeviceDropdowns();
      if (
        elements.learnPanel &&
        !elements.learnPanel.classList.contains("hidden") &&
        elements.learnPanelTitle
      ) {
        elements.learnPanelTitle.textContent = t("bindings.waitingMidiTitle");
      }
    });
  }

  function completeInitialDeviceLoad() {
    if (!discovery.initialDeviceLoadPending) return;
    discovery.initialDeviceLoadPending = false;
    popover.renderDeviceDropdowns();
  }

  const routeUi = { elements, routeEditor, routeView, t };
  const connectionServices = { connection, discovery, invoke, onDisconnected, onProfileDeviceSelected, showMain };

  const routes = createRouteState({
    ...routeUi,
    connection,
    findDeviceBySavedIdentity: (...args) => devices.findDeviceBySavedIdentity(...args),
    renderDeviceDropdowns: (...args) => popover.renderDeviceDropdowns(...args),
    routePolicy,
  });

  const popover = createRoutePopover({
    ...routes,
    ...routeUi,
    lifetime,
    connection,
    discovery,
    refreshMidiDevices: (...args) => midiActions.refreshMidiDevices(...args),
    renderRoutesPopover: (...args) => routeActions.renderRoutesPopover(...args),
    resolveMidiDeviceStatusPresentation,
  });

  const devices = createDeviceOptions({
    currentRoutesForSave: routes.currentRoutesForSave,
    discovery,
    routeView,
    t,
    updateRouteFromSelect: (...args) => routeActions.updateRouteFromSelect(...args),
  });

  const routeActions = createRouteEditor({
    ...devices,
    ...popover,
    ...routes,
    ...routeUi,
    resyncFeedback: (inputDeviceId) => invoke("resync_midi_feedback", { inputDeviceId }),
    connectedRoutes: () => connection.connectedRoutes,
    applyRoutes: (...args) => routeConnection.applyRoutes(...args),
    discovery,
    refreshMidiDevices: (...args) => midiActions.refreshMidiDevices(...args),
  });

  const inventory = createInventory({
    MIDI_ENUM_MIN_INTERVAL_MS,
    MIDI_OUTPUT_ENUM_DELAY_MS,
    discovery,
    invoke,
    onDeviceInventoryChanged,
  });

  const routeConnection = createConnection({
    ...routes,
    ...connectionServices,
    elements,
    onConnected,
    reconcileMidiRoutes,
    refreshSessions,
    renderDeviceDropdowns: popover.renderDeviceDropdowns,
    routeWithResolvedNames: devices.routeWithResolvedNames,
    startSessionRefresh,
    stopSessionRefresh,
    t,
  });

  const availability =
    createAvailability({
      ...routeConnection,
      ...routes,
      ...inventory,
      ...connectionServices,
      MIDI_AUTO_REFRESH_INTERVAL_MS,
      MIDI_AVAILABILITY_CONNECTED_INTERVAL_MS,
      MIDI_AVAILABILITY_DISCONNECTED_INTERVAL_MS,
      elements,
      autoSelectStartupDevice: (snapshot) => midiActions.autoSelectStartupDevice(snapshot),
      canReconcileMidi: () => canReconcileMidi() && !learning.session?.active,
      refreshMidiDevices: (...args) => midiActions.refreshMidiDevices(...args),
      renderDeviceDropdowns: popover.renderDeviceDropdowns,
      routeWithResolvedNames: devices.routeWithResolvedNames,
      stopSessionRefresh,
      t,
    });

  const midiActions = createConnect({
    ...routeConnection,
    openLearnPanel,
    closeLearnPanel,
    cancelLearnPanel,
    stopSessionRefresh,
    ...routes,
    ...popover,
    ...availability,
    ...routeUi,
    ...connectionServices,
    LEARN_POLL_MS,
    addBindingFromLearn,
    enumerateMidiDevices: inventory.enumerateMidiDevices,
    getSavedMidiDeviceIds,
    learning,
  });

  function dispose() {
    discovery.disposed = true;
    lifetime.dispose();
    stopSessionRefresh();
    availability.stopAutoRefresh();
    clearTimeout(discovery.availabilityTimer);
    discovery.availabilityTimer = null;
    cancelLearnPanel();
    popover.closeRoutesPopover();
  }

  return {
    dispose,
    bindUi,
    refreshMidiDevices: midiActions.refreshMidiDevices,
    loadMidiDevicesWithRetry: midiActions.loadMidiDevicesWithRetry,
    attemptAutoConnect: midiActions.attemptAutoConnect,
    startSessionRefresh: () => startSessionRefresh(refreshSessions || (async () => {}), elements.mainScreen),
    stopSessionRefresh,
    startLearnBinding: midiActions.startLearnBinding,
    openLearnPanel,
    closeLearnPanel,
    cancelLearnPanel,
    connectSelected: midiActions.connectSelected,
    disconnect: midiActions.disconnect,
    syncToProfileDevice: midiActions.syncToProfileDevice,
    completeInitialDeviceLoad,
    getDesiredMidiPreference: routes.getDesiredMidiPreference,
    checkAvailabilityNow: availability.checkAvailabilityLoop,
    getDeviceMappingLabel: devices.getDeviceMappingLabel,
  };
}
