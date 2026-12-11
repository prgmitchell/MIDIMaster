import { createProfileWriteQueue } from "../features/profiles/write_queue.js";
import { createBindingPersistence } from "../features/bindings/controllers/binding_persistence.js";
import { getFaderModifiers } from "../core/fader_modifiers.js";
import { createApplicationState } from "./application_state.js";
import { createClientPreferences } from "./controllers/client_preferences.js";
import { createBindingFeedback } from "./controllers/binding_feedback.js";
import { createIntegrationState } from "./controllers/integration_state.js";
import { createBindingDisplay } from "./controllers/binding_display.js";
import { createMidiDisplay } from "./controllers/midi_display.js";
import { createVolumeEvents } from "./controllers/volume_events.js";
import { createBindingCreation } from "./controllers/binding_creation.js";
import { createBackendEvents } from "./controllers/backend_events.js";
import { createStartup } from "./controllers/startup.js";
import { createUpdateDialog } from "./controllers/update_dialog.js";

import { mountFeatureTemplates } from "./feature_templates.js";
import { createUiLifetime } from "./ui_lifetime.js";

import { DEFAULT_OSD_SETTINGS, clampOsdOpacity, clampOsdScale } from "../core/osd_settings.js";
import { PLUGINS_ICON_DATA, createPluginsTabs } from "../features/plugins/tabs.js";
import { createSettingsFeature } from "../features/settings/settings.js";
import { createProfilesFeature } from "../features/profiles/profiles.js";
import { createBindingsFeature } from "../features/bindings/bindings.js";
import { normalizeFaderCurvePresets } from "../features/bindings/fader_curve_presets.js";

import { createTargetsFeature } from "../features/targets/targets.js";
import { createMidiFeature } from "../features/midi/midi.js";
import { createMidiConnectionStatusHandler } from "../features/midi/connection_status.js";
import { getBindingTargets, setBindingTargets } from "../core/binding_model.js";
import { createTargetCore } from "../core/target_core.js";
import { createConnectionsPanelController } from "../app/connections_panel.js";
import { createAlertsController } from "../app/alerts.js";
import { createTauriBridge } from "../app/bootstrap.js";
import { normalizeMidiPreference, normalizeMidiRoutes } from "../core/midi_preferences.js";
import {
  appearanceFromLegacyTheme,
  applyAppearanceToDocument,
  defaultAppearanceSettings,
  normalizeAppearanceSettings,
} from "../app/appearance.js";
import { createMidiInventoryController } from "../app/midi_inventory_controller.js";
import { createSessionRefresher } from "../app/session_refresh.js";
import { createPluginRuntime } from "../app/plugin_runtime.js";

import { createDomRefs } from "../app/dom_refs.js";
import { createAppShell } from "../app/app_shell.js";
import { createSettingsStore } from "../app/settings_store.js";
import { performanceAudit } from "../app/performance_audit_api.js";
import { createBindingLookupIndex } from "../app/binding_lookup_index.js";

import { createEventSubscriptions } from "../app/event_subscriptions.js";
import { createMidiEventDispatch } from "../app/midi_event_dispatch.js";
import { applyTranslations, setLocale, supportedLocales, t } from "../app/i18n.js";

export function createApplication() {
  mountFeatureTemplates();
  const lifetime = createUiLifetime();
  const startupLogger = window.__MIDIMASTER_DIAG__;

  function diagnosticInfo(event, details = "") {
    startupLogger?.log?.("info", "frontend_app", event, details);
  }

  function diagnosticError(event, error) {
    if (startupLogger?.error) {
      startupLogger.error("frontend_app", event, error);
      return;
    }
    console.error(`[midimaster:frontend_app] ${event}`, error);
  }

  const tauriBridge = createTauriBridge();
  const { invoke, listen } = tauriBridge;
  const eventSubscriptions = createEventSubscriptions({ listen });

  function recordPerformanceResult(metric, value, kind = "operation", dimensions = {}) {
    if (!performanceAudit.enabled || !Number.isFinite(Number(value))) return Promise.resolve(false);
    return invoke("perf_audit_record_result", {
      metric,
      value: Number(value),
      unit: "ms",
      kind,
      dimensions,
    }).catch(() => false);
  }

  const {
    features,
    profileState,
    audioState,
    viewState,
    clientPreferences,
    liveState,
    osdState,
    startupState,
  } = createApplicationState();

  // Keep the app feeling native by disabling the default browser context menu.
  lifetime.listen(document, "contextmenu", (event) => {
    event.preventDefault();
  });

  function setBindings(bindings) {
    profileState.bindings = bindings;
    profileState.bindingLookupIndex = createBindingLookupIndex(bindings);
    try {
      getPluginHost()?.setBindings?.(bindings);
    } catch (error) {
      diagnosticError("plugin_bindings_update_failed", error);
    }
  }

  const getBindings = () => profileState.bindings;
  const getActiveProfileName = () => profileState.name;
  const getProfilePluginSettings = () => profileState.pluginSettings;
  const getOsdSettings = () => osdState.settings;
  const setOsdSettings = (next) => { osdState.settings = next; };
  const profileWrites = createProfileWriteQueue();
  const bindingEdits = createBindingPersistence({
    profileWrites, invoke, getBindings, setBindings,
    getProfileName: getActiveProfileName,
  });

  function getPluginHost() {
    return features.plugins?.getPluginHost?.() || null;
  }

  function getIntegrationDisplayMetadata(integrationId) {
    return features.plugins?.getIntegrationDisplayMetadata?.(integrationId) || null;
  }

  async function startPluginHostIfNeeded(options) {
    return features.plugins?.startPluginHostIfNeeded?.(options);
  }

  const dom = createDomRefs();
  const { midiStatus } = dom.midi;
  const { mainScreen, appShell, appNavItems } = dom.shell;
  const { connectionsPanel } = dom.connections;
  const { resetAppDataButton } = dom.settings;
  const alertsController = createAlertsController(dom.alerts);
  const showAlert = (title, message = "") => alertsController.showAlert(message, title);
  const { showChoices, showConfirm } = alertsController;
  const bindTauriApi = tauriBridge.bind;

  const masterIconData =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 18 18'><rect width='18' height='18' rx='4' fill='%232b2d42'/><path d='M5 4h2v10H5zM11 4h2v10h-2z' fill='white'/></svg>";
  const focusIconData =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 18 18'><rect width='18' height='18' rx='4' fill='%232b2d42'/><circle cx='9' cy='9' r='5.5' stroke='white' stroke-width='2' fill='none'/><circle cx='9' cy='9' r='1.5' fill='white'/></svg>";
  const mediaPlayPauseIconData =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 18 18'><rect width='18' height='18' rx='4' fill='%232b2d42'/><path d='M4.5 4.2l4.4 4.8-4.4 4.8z' fill='white'/><rect x='10.5' y='4.3' width='1.8' height='9.4' rx='.4' fill='white'/><rect x='13.1' y='4.3' width='1.8' height='9.4' rx='.4' fill='white'/></svg>";
  const mediaNextTrackIconData =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 18 18'><rect width='18' height='18' rx='4' fill='%232b2d42'/><path d='M4 4l5 5-5 5zM9 4l5 5-5 5z' fill='white'/><rect x='14' y='4' width='1.5' height='10' fill='white'/></svg>";
  const mediaPrevTrackIconData =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 18 18'><rect width='18' height='18' rx='4' fill='%232b2d42'/><path d='M14 4L9 9l5 5zM9 4L4 9l5 5z' fill='white'/><rect x='2.5' y='4' width='1.5' height='10' fill='white'/></svg>";
  const mediaStopIconData =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 18 18'><rect width='18' height='18' rx='4' fill='%232b2d42'/><rect x='5' y='5' width='8' height='8' rx='1.2' fill='white'/></svg>";
  const themeStorageKey = "uiTheme";
  const appearanceStorageKey = "midimasterAppearance";
  const BACKEND_ECHO_SUPPRESSION_MS = 220;
  const INTEGRATION_ACTIVE_ECHO_SUPPRESSION_MS = 1000;
  const FADER_TRIGGER_FLASH_MIN_MS = 120;

  function loadStoredAppearance() {
    try {
      const stored = localStorage.getItem(appearanceStorageKey);
      if (stored) {
        return normalizeAppearanceSettings(JSON.parse(stored));
      }
      const storedTheme = localStorage.getItem(themeStorageKey);
      if (storedTheme === "dark" || storedTheme === "light" || storedTheme === "system") {
        return appearanceFromLegacyTheme(storedTheme);
      }
    } catch {
      // ignore storage failures
    }
    return defaultAppearanceSettings();
  }

  const audioInventory = {
    getSessions: () => audioState.sessions,
    getFocusedSession: () => audioState.focusedSession,
    getPlaybackDevices: () => audioState.playbackDevices,
    getRecordingDevices: () => audioState.recordingDevices,
  };
  const targetIcons = {
    masterIconData, focusIconData, mediaPlayPauseIconData,
    mediaNextTrackIconData, mediaPrevTrackIconData, mediaStopIconData,
  };
  const targetCore = createTargetCore({
    ...audioInventory, ...targetIcons, getPluginHost, getIntegrationDisplayMetadata,
    getIntegrationTargetState: (...args) => integrationState.getIntegrationStateForTarget(...args),
  });

  const { targetsMatch, resolveTargetVolume, resolveTargetKey, resolveOsdTarget, getVolumeForTarget, getMuteForTarget } = targetCore;
  const defaultOsdSettings = DEFAULT_OSD_SETTINGS;

  function applyOsdAppearanceAttributes(settings = {}) {
    const style = String(settings.style || defaultOsdSettings.style).trim() || defaultOsdSettings.style;
    const opacity = clampOsdOpacity(settings.opacity ?? defaultOsdSettings.opacity);
    const scale = clampOsdScale(settings.scale ?? defaultOsdSettings.scale);
    document.body.dataset.osdStyle = style;
    document.body.style.setProperty("--osd-opacity", String(opacity));
    document.body.style.setProperty("--osd-scale", String(scale));
  }

  applyOsdAppearanceAttributes(defaultOsdSettings);

  function stripDeviceStateSuffix(label) {
    return String(label || "")
      .replace(/\s*\((?:Unavailable|Disconnected)\)\s*$/i, "")
      .trim();
  }

  function showMain(inputName, outputName, options = {}) {
    if (mainScreen?.classList?.contains?.("active")) {
      mainScreen.classList.remove("hidden");
    }
    const input = stripDeviceStateSuffix(inputName) || t("midi.notSelected");
    const output = stripDeviceStateSuffix(outputName) || t("midi.notSelected");
    const routeCount = Number(options.routeCount || options.routes?.length || 0);
    midiStatus.textContent =
      routeCount > 1
        ? t("midi.statusConnectedMultiple", { input, output, count: routeCount })
        : t("midi.statusConnected", { input, output });
  }

  const midiConnectionStatus = createMidiConnectionStatusHandler({
    normalizeRoutes: normalizeMidiRoutes,
    setActiveRouteCount: (count) => {
      viewState.activeMidiRouteCount = count;
    },
    showMain,
    statusElement: midiStatus,
    translate: t,
  });

  function enabledMidiRouteCount(routes = []) {
    return normalizeMidiRoutes({ routes }).filter((route) => route.enabled !== false).length;
  }

  function knownMidiRouteCount() {
    const devices = profileState.bindings.flatMap((b) => [b.device_id, ...getFaderModifiers(b).map((item) => item.control?.device_id)]).filter(Boolean);
    return Math.max(viewState.activeMidiRouteCount || 0, normalizeMidiRoutes(profileState.midiPreference).length, new Set(devices).size);
  }

  async function preparePage(page) {
    if (page === "plugins") {
      await openConnectionsPanel();
      return;
    }
    if (page === "profiles") {
      await features.profiles?.refreshProfiles?.(profileState.name || "Default");
      return;
    }
    if (page === "settings") {
      await features.settings?.loadOsdSettings();
      await features.settings?.loadMonitorOptions();
      await features.settings?.loadAppSettings();
      await features.settings?.loadCurrentAppVersion?.();
      features.settings?.syncAppSettingsUI(settingsStore.get());
      features.settings?.ensureAutoUpdateCheck?.();
      features.settings?.openSettingsPanel?.();
      features.settings?.renderAllSettingsSelectDropdowns?.();
      features.settings?.syncOsdAppearanceControls?.();
    }
  }

  const appShellRuntime = createAppShell({ ...dom.shell, preparePage });
  const { scheduleSidebarNavIndicatorSync, switchAppPage } = appShellRuntime;
  const showUpdateAvailableDialog = createUpdateDialog({
    invoke,
    getSettingsFeature: () => features.settings,
    switchAppPage,
    updateStatus: dom.settings.settingsUpdateStatus,
    reportError: diagnosticError,
  });

  applyAppearanceToDocument(loadStoredAppearance(), { matchMediaSource: window });

  const { refreshSessions } = createSessionRefresher({
    invoke,
    getState: () => ({ ...audioState }),
    setState: (patch) => Object.assign(audioState, patch),
    actions: {
      isBindingInteractionActive: (...args) => bindingDisplay.isBindingInteractionActive(...args),
      renderBindings: (...args) => features.bindings?.renderBindings(...args),
      updateBindingValues: (...args) => bindingDisplay.updateBindingValues(...args),
      updateBindingTargetDisplays: () => features.bindings?.updateBindingTargetDisplays?.(),
    },
    getLastVolumeUpdateAt: () => liveState.lastVolumeUpdateAt,
  });

  const midiEventDispatch = createMidiEventDispatch({
    shouldPreserve: (payload) =>
      bindingDisplay.bindingIsButtonLike(midiDisplay.findBindingForEvent(payload), payload),
    applyEvent: (payload) => midiDisplay.applyMidiUiEvent(payload),
  });

  function midiControlSignature(deviceId, control) {
    if (!control) return "";
    return [
      String(deviceId || ""),
      Number(control.channel),
      Number(control.controller),
      String(control.msg_type || control.msgType || "ControlChange"),
    ].join(":");
  }

  function getLiveMidiValueForControl(deviceId, control) {
    const key = midiControlSignature(deviceId, control);
    if (!key) return null;
    const value = liveState.liveMidiValuesByControl.get(key);
    return typeof value === "number" ? value : null;
  }

  const settingsStore = createSettingsStore({
    invoke,
    normalizeFaderCurvePresets,
    supportedLanguages: supportedLocales.map((locale) => locale.code),
    onChange: (settings) => features.bindings?.setCompactBindings?.(settings.compactBindings),
  });

  function applyGlobalAppearance(nextAppearance) {
    const appearance = normalizeAppearanceSettings(nextAppearance || settingsStore.get().appearance);
    settingsStore.update({ appearance });
    return applyAppearanceToDocument(appearance, { matchMediaSource: window });
  }

  async function saveFaderCurvePresets(nextPresets) {
    const presets = normalizeFaderCurvePresets(nextPresets);
    const saved = await invoke("update_fader_curve_presets", { presets });
    const normalized = normalizeFaderCurvePresets(saved);
    settingsStore.update({ faderCurvePresets: normalized });
    return normalized;
  }

  function bindSystemAppearanceListener() {
    const query =
      typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    if (!query) return;
    const handler = () => {
      const appearance = normalizeAppearanceSettings(
        settingsStore.get().appearance || loadStoredAppearance(),
      );
      if (appearance.activeThemeId === "system") {
        applyGlobalAppearance(appearance);
        features.settings?.syncAppearanceControls?.();
      }
    };
    if (typeof query.addEventListener === "function") {
      lifetime.listen(query, "change", handler);
    } else if (typeof query.addListener === "function") {
      query.addListener(handler);
    }
  }

  const preferenceActions = createClientPreferences({
    clientPreferences,
    invoke,
    profileState,
    settingsStore,
    stripDeviceStateSuffix,
  });

  const bindingFeedback = createBindingFeedback({ features });

  const integrationState = createIntegrationState({ liveState });

  const bindingDisplay = createBindingDisplay({ audioState, features, liveState });

  const midiDisplay = createMidiDisplay({
    ...bindingDisplay,
    ...bindingFeedback,
    BACKEND_ECHO_SUPPRESSION_MS,
    FADER_TRIGGER_FLASH_MIN_MS,
    INTEGRATION_ACTIVE_ECHO_SUPPRESSION_MS,
    applyVolumeUpdatePayload: (...args) => volumeEvents.applyVolumeUpdatePayload(...args),
    features,
    knownMidiRouteCount,
    getTargetMetadata: () => [audioState.sessions, audioState.playbackDevices,
      audioState.recordingDevices, audioState.focusedSession],
    liveState,
    midiControlSignature,
    profileState,
    resolveTargetVolume,
    resolveTargetKey,
    targetsMatch,
  });

  const volumeEvents = createVolumeEvents({
    ...bindingDisplay,
    ...integrationState,
    liveState,
    profileState,
    syncButtonValueVisual: midiDisplay.syncButtonValueVisual,
    targetsMatch,
  });

  const { addBindingFromLearn } = createBindingCreation({
    features,
    selection: viewState.bindingSelection,
    showAlert,
    bindingEdits,
    elements: dom.midi,
    profileState,
  });

  const backendEvents = createBackendEvents({
    ...bindingFeedback,
    ...bindingDisplay,
    ...integrationState,
    ...midiDisplay,
    setBindings,
    applyOsdAppearanceAttributes,
    defaultOsdSettings,
    diagnosticError,
    eventSubscriptions,
    features,
    liveState,
    mainScreen,
    midiConnectionStatus,
    midiStatus,
    osdState,
    profileState, invoke, getPluginHost,
    queueMidiUiEvent: midiEventDispatch.queue,
    queuePerfMidiDispatch: midiEventDispatch.queuePerformance,
    refreshSessions,
    requestBindingsRerender,
    showAlert,
    takePerfMidiDispatch: midiEventDispatch.takePerformance,
    targetsMatch,
  });

  const midiInventoryController = createMidiInventoryController({
    invoke,
    settingsStore,
    syncSettingsUi: (patch) => features.settings?.syncAppSettingsUI?.(patch),
    showChoices,
    translate: t,
    reportError: diagnosticError,
  });
  const { queueSubmit: queueMidiDeviceInventorySubmit, maybePromptConsent: maybePromptMidiDeviceInventoryConsent } = midiInventoryController;

  const startup = createStartup({
    ...preferenceActions,
    setBindings,
    applyGlobalAppearance,
    applyOsdAppearanceAttributes,
    bindSystemAppearanceListener,
    bindTauriApi,
    clientPreferences,
    diagnosticError,
    diagnosticInfo,
    features,
    invoke,
    loadStoredAppearance,
    mainScreen,
    maybePromptMidiDeviceInventoryConsent,
    midiStatus,
    osdState,
    profileState,
    queueMidiDeviceInventorySubmit,
    recordPerformanceResult,
    refreshSessions,
    requestBindingsRerender,
    settingsStore,
    setupListeners: backendEvents.setupListeners,
    showAlert,
    showUpdateAvailableDialog,
    startupState,
    viewState,
  });

  features.plugins = createPluginRuntime({
    invoke,
    listen,
    isOsdWindow: false,
    getActiveProfileName,
    getProfilePluginSettings,
    getBindings,
    getProfilesFeature: () => features.profiles,
    getBindingsFeature: () => features.bindings,
    getConnectionsPanel: () => connectionsPanel,
    getBindingTargets,
    setBindingTargets,
    bindingEdits,
    isBindingInteractionActive: bindingDisplay.isBindingInteractionActive,
    requestBindingsRerender,
    mountConnectionsTabs: (options) => features.connections?.mountConnectionsTabs?.(options),
    showAlert,
    showConfirm,
  });

  function mountFeature(name, create, options) {
    diagnosticInfo(name + "_factory_start");
    const feature = create({ invoke, dom: dom[name], i18n: { t }, ...options });
    features[name] = feature;
    diagnosticInfo(name + "_factory_ok");
    diagnosticInfo(name + "_bind_start");
    feature.bindUi();
    void feature.start?.();
    diagnosticInfo(name + "_bind_ok");
  }

  mountFeature("settings", createSettingsFeature, {
    listen,
    i18n: { applyTranslations, setLocale, supportedLocales, t },
    getOsdSettings,
    setOsdSettings,
    getMonitorOptions: () => osdState.monitors,
    setMonitorOptions: (next) => {
      osdState.monitors = next;
    },
    settingsStore,
    applyAppearance: applyGlobalAppearance,
    showAlert,
    onUpdateAvailableClick: showUpdateAvailableDialog,
    onMidiDeviceInventoryConsentChanged: () => {
      queueMidiDeviceInventorySubmit("consent_changed");
    },
  });

  mountFeature("profiles", createProfilesFeature, {
    getActiveProfileName,
    setActiveProfileName: (next) => {
      profileState.name = next;
    },
    getProfilePluginSettings,
    setProfilePluginSettings: (next) => {
      profileState.pluginSettings = next;
    },
    getBindings,
    setBindings,
    profileWrites,
    bindingFallbackName,
    renderBindings: (...args) => features.bindings?.renderBindings(...args),
    getPluginHost,
    startPluginHostIfNeeded,
    getOsdSettings,
    setOsdSettings,
    applyOsdSettings: features.settings.applyOsdSettings,
    getCurrentMidiPreference: () =>
      features.midi?.getDesiredMidiPreference?.() || profileState.midiPreference,
    setActiveProfileMidiPreference: (next) => {
      profileState.midiPreference = normalizeMidiPreference(next);
    },
    setInteractionBusy: appShellRuntime.setInteractionBusy,
    onProfileLoaded: async ({ midiDevicePreference, midiDevicePreferenceSet }) => {
      const finish = performanceAudit.begin("profile-midi-sync");
      profileState.midiPreference = normalizeMidiPreference({
        ...(midiDevicePreference || {}),
        configured: Boolean(midiDevicePreferenceSet),
      });
      try {
        await features.midi?.syncToProfileDevice?.(profileState.midiPreference);
        finish();
      } catch (error) {
        finish({ ok: false });
        throw error;
      }
    },
    showAlert,
    showChoices,
  });

  mountFeature("targets", createTargetsFeature, {
    getPluginHost,
    ...audioInventory, ...targetIcons, ...targetCore,
  });

  mountFeature("bindings", createBindingsFeature, {
    getBindings,
    bindingFallbackName,
    getMidiDeviceLabel: (id) => features.midi?.getDeviceMappingLabel(id) || preferenceActions.midiDeviceLabelForBindingDevice(id),
    buildTargetSelect: features.targets.buildTargetSelect,
    getVolumeForTarget,
    getMuteForTarget,
    bindingEdits,
    getFaderCurvePresets: () => settingsStore.get().faderCurvePresets || [],
    saveFaderCurvePresets,
    selection: viewState.bindingSelection,
    bindingInteractionTimes: liveState.bindingInteractionTimes,
    bindingLastValues: liveState.bindingLastValues,
    bindingMuteValues: liveState.bindingMuteValues,
    getLiveMidiValueForControl,
    createTargetIcon,
    resolveOsdTarget,
    showAlert,
    showConfirm,
  });

  mountFeature("midi", createMidiFeature, {
    showMain,
    refreshSessions,
    addBindingFromLearn,
    getSavedMidiDeviceIds: preferenceActions.getSavedMidiDeviceIds,
    onConnected: (connection = {}) => {
      viewState.activeMidiRouteCount = enabledMidiRouteCount(connection.routes || []);
      queueMidiDeviceInventorySubmit("midi_connected");
    },
    onDisconnected: () => {
      viewState.activeMidiRouteCount = 0;
    },
    reconcileMidiRoutes: features.profiles.reconcileMidiRoutes,
    canReconcileMidi: () => !features.bindings?.hasMidiMappingDraft?.(),
    onDeviceInventoryChanged: () => {
      queueMidiDeviceInventorySubmit("device_inventory_changed");
    },
    onProfileDeviceSelected: async (nextPreference) => {
      await features.profiles.updateProfileMidiPreference(nextPreference);
      queueMidiDeviceInventorySubmit("midi_routes_changed");
    },
  });

  function bindingFallbackName(_binding, index) {
    return t("bindings.bindingFallback", { number: index + 1 });
  }

  function requestBindingsRerender(reason = "") {
    features.bindings?.requestSafeRerender(reason);
  }

  function createTargetIcon(option) {
    return features.targets?.createTargetIcon?.(option) || document.createElement("span");
  }

  function closeConnectionsPanel() {
    if (!connectionsPanel) {
      return;
    }
    connectionsPanel.classList.add("hidden");
  }

  const pluginsTabs = createPluginsTabs({
    invoke,
    i18n: { t },
    getPluginHost,
    reloadPlugins: () => features.connections?.reloadPlugins?.(),
    showConfirm,
  });

  features.connections = createConnectionsPanelController({
    dom: {
      ...dom.connections,
      closeConnectionsPanel,
    },
    pluginsTabs: { ...pluginsTabs, PLUGINS_ICON_DATA },
    i18n: { t },
    getPluginHost,
    setPluginHost: (next) => features.plugins?.setPluginHost?.(next),
    startPluginHostIfNeeded,
  });

  const openConnectionsPanel = (...args) => features.connections?.openConnectionsPanel?.(...args);

  features.connections?.bindUi?.();

  appNavItems.forEach((item) => {
    lifetime.listen(item, "click", async () => {
      const page = item.dataset.page || "bindings";
      await switchAppPage(page);
    });
  });

  lifetime.listen(window, "resize", scheduleSidebarNavIndicatorSync);
  lifetime.listen(appShell, "transitionend", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    if (
      target === appShell ||
      target.closest(".app-sidebar") ||
      target.classList.contains("sidebar-nav-item")
    ) {
      scheduleSidebarNavIndicatorSync();
    }
  });
  scheduleSidebarNavIndicatorSync();

  alertsController.bindUi();

  if (resetAppDataButton) {
    lifetime.listen(resetAppDataButton, "click", async () => {
      const confirmed = await alertsController.showConfirm({
        title: t("settings.resetAppData"),
        message: t("settings.resetAppDataConfirmMessage"),
        confirmLabel: t("common.reset"),
        cancelLabel: t("common.cancel"),
        confirmVariant: "danger",
      });
      if (!confirmed) {
        return;
      }
      try {
        await invoke("reset_app_data");
      } catch (error) {
        console.error("Failed to reset app data", error);
      }
      localStorage.clear();
      window.location.reload();
    });
  }

  lifetime.listen(document, "pointermove", features.bindings.updateBindingDrag);
  lifetime.listen(document, "pointerup", features.bindings.endBindingDrag);
  lifetime.listen(document, "pointercancel", features.bindings.cancelBindingDrag);

  let disposal = null;
  function dispose() {
    if (disposal) return disposal;
    lifetime.dispose();
    features.bindings?.dispose?.();
    features.midi?.dispose?.();
    features.targets?.dispose?.();
    features.settings?.dispose?.();
    midiInventoryController.dispose();
    midiEventDispatch.clearPerformance();
    invoke("stop_midi_device").catch(() => {});
    disposal = backendEvents.disposeSolo().finally(() => features.profiles?.dispose?.().catch((error) => diagnosticError("profile_shutdown_save_failed", error)))
      .finally(() => Promise.allSettled([eventSubscriptions.dispose(), features.plugins?.dispose?.()]));
    return disposal;
  }
  lifetime.listen(window, "beforeunload", dispose);

  return { start: startup.init, dispose };
}
