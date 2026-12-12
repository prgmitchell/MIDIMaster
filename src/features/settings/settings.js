import { clampNumber } from "../../app/appearance_palette.js";
import { createUiLifetime } from "../../app/ui_lifetime.js";
import { bindAppearanceControls } from "./controllers/appearance_events.js";
import { createPreferences } from "./controllers/preferences.js";
import { createMonitors } from "./controllers/monitors.js";
import { createDropdowns } from "./controllers/dropdowns.js";
import { createOsdSettings } from "./controllers/osd_settings.js";
import { createNavigation } from "./controllers/navigation.js";
import { createOsdAppearance } from "./controllers/osd_appearance.js";
import { createAppearanceEditor } from "./controllers/appearance_editor.js";
import { createColorPicker } from "./controllers/color_picker.js";
import { createAppearancePresets } from "./controllers/appearance_presets.js";

import { getBuiltInAppearancePresets } from "../../app/appearance.js";

import { createVirtualAudioSettingsController } from "./virtual_audio.js";
import { createUpdaterController } from "./updater_controller.js";
import {
  APPEARANCE_COLOR_CONTROLS,
  COLOR_PICKER_SWATCHES,
  createAppearanceColorPickerState,
} from "./appearance_controls.js";

export function createSettingsFeature({
  invoke,
  dom,
  i18n,
  getOsdSettings,
  setOsdSettings,
  getMonitorOptions,
  setMonitorOptions,
  settingsStore,
  showAlert,
  onUpdateAvailableClick,
  onMidiDeviceInventoryConsentChanged,
}) {
  if (typeof invoke !== "function") {
    throw new Error("createSettingsFeature: invoke is required");
  }
  if (
    !settingsStore ||
    typeof settingsStore.get !== "function" ||
    typeof settingsStore.update !== "function"
  ) {
    throw new Error("createSettingsFeature: settingsStore is required");
  }
  const lifetime = createUiLifetime();
  const elements = dom && typeof dom === "object" ? dom : {};
  let uiBound = false;
  const t = (key, params = {}) =>
    i18n && typeof i18n.t === "function" ? i18n.t(key, params) : String(key || "");
  const applyTranslations = () => {
    if (i18n && typeof i18n.applyTranslations === "function") {
      i18n.applyTranslations(elements.settingsPanel || document);
    }
  };
  const showSettingsAlert = typeof showAlert === "function" ? showAlert : null;
  const monitorView = {
    monitorDropdownEl: null,
    monitorMenuEl: null,
    monitorDisplayEl: null,
    monitorDocClickBound: false,
  };

  const viewState = {
    settingsDocClickBound: false,
    osdAppearanceRaf: 0,
    osdPreviewResizeObserver: null,
  };
  const settingsSelectDropdowns = new Map();

  const appearanceColorPickerState = createAppearanceColorPickerState();
  const defaultSettingsSection = "startup";
  const languageOptions = Array.isArray(i18n?.supportedLocales)
    ? i18n.supportedLocales
    : [{ code: "en", label: "English" }];
  const appearanceBuiltInPresets = getBuiltInAppearancePresets();
  const appearanceBuiltInPresetIds = new Set(appearanceBuiltInPresets.map((preset) => preset.id));
  const virtualAudio = createVirtualAudioSettingsController({
    invoke,
    dom: elements,
    i18n,
    showAlert: showSettingsAlert,
    renderSelectDropdown: (select) => renderSettingsSelectDropdown(select),
  });
  const updater = createUpdaterController({
    invoke,
    dom: elements,
    translate: t,
    getSettings: settingsStore.get,
  });
  const { render: renderUpdateUi, checkForUpdates, ensureAutoUpdateCheck, installAvailableUpdate,
    loadCurrentVersion: loadCurrentAppVersion } = updater;

  function sliderFillPercent(inputEl, value) {
    if (!inputEl) return 0;
    const min = Number(inputEl.min || 0);
    const max = Number(inputEl.max || 100);
    const range = max - min;
    if (!Number.isFinite(min) || !Number.isFinite(max) || range <= 0) return 0;
    return Math.min(100, Math.max(0, ((Number(value) - min) / range) * 100));
  }

  const appearance = {
    elements, invoke, settingsStore, sliderFillPercent, t,
    applyAppearanceUpdate: (...args) => editor.applyAppearanceUpdate(...args),
  };
  const presets = createAppearancePresets({
    ...appearance, appearanceBuiltInPresetIds, appearanceBuiltInPresets, clampNumber,
  });
  const picker = createColorPicker({
    ...appearance, appearanceEl: presets.appearanceEl, appearanceColorPickerState, colorPickerSwatches: COLOR_PICKER_SWATCHES,
  });
  const editor = createAppearanceEditor({ ...appearance, ...presets, appearanceColorControls: APPEARANCE_COLOR_CONTROLS });
  const { syncAppearanceControls } = editor;

  const osd = {
    elements, invoke, lifetime, viewState, getOsdSettings, setOsdSettings, monitorView, sliderFillPercent, t,
  };
  const { syncOsdAppearanceUi } = createOsdAppearance(osd);
  // Navigation and OSD controls can request a dropdown refresh after all controllers are mounted.
  const refreshOsdControls = (...args) => syncOsdAppearanceControls(...args);
  const navigation = createNavigation({
    ...osd, defaultSettingsSection, syncAppearanceControls, syncOsdAppearanceControls: refreshOsdControls, virtualAudio,
  });
  const osdSettings = createOsdSettings({
    ...osd, renderSettingsSelectDropdown: (...args) => renderSettingsSelectDropdown(...args),
    syncOsdAppearanceControls: refreshOsdControls, syncOsdAppearanceUi,
  });
  const dropdowns = createDropdowns({
    ...osd, settingsSelectDropdowns, syncAppearanceControls, syncOsdSettingsUi: osdSettings.syncOsdSettingsUi,
  });
  const { renderSettingsSelectDropdown, renderAllSettingsSelectDropdowns, syncOsdAppearanceControls } = dropdowns;
  const { renderMonitorDropdownOptions, loadMonitorOptions } = createMonitors({
    ...osd, ...osdSettings, closeMonitorDropdown: dropdowns.closeMonitorDropdown, setMonitorOptions,
  });
  const preferences = createPreferences({
    ...appearance, applyTranslations, i18n, languageOptions, renderSettingsSelectDropdown, renderUpdateUi,
    showSettingsAlert,
  });

  function bindUi() {
    if (uiBound) return;
    uiBound = true;
    virtualAudio.bindUi();
    navigation.bindUi();
    osdSettings.bindUi({ lifetime, getMonitorOptions, renderMonitorDropdownOptions });
    preferences.bindUi({ lifetime, invoke, ensureAutoUpdateCheck, onMidiDeviceInventoryConsentChanged });
    bindAppearanceControls({ lifetime, panel: elements.settingsPanel, presets, editor, picker,
      pickerState: appearanceColorPickerState, sliderFillPercent, t });
    updater.bindUi(lifetime, onUpdateAvailableClick);

    if (elements.openLogsFolderButton) {
      lifetime.listen(elements.openLogsFolderButton, "click", async () => {
        try {
          await invoke("open_logs_folder");
        } catch (error) {
          console.error(`Unable to open logs folder: ${error}`);
        }
      });
    }
    lifetime.listen(window, "midimaster:locale-changed", () => {
      applyTranslations();
      renderAllSettingsSelectDropdowns();
      renderMonitorDropdownOptions(typeof getMonitorOptions === "function" ? getMonitorOptions() || [] : []);
      renderUpdateUi();
    });
    renderAllSettingsSelectDropdowns();
    dropdowns.scheduleSettingsControlSync();
  }

  let pageRevision = 0;
  function leavePage() {
    pageRevision++;
    virtualAudio.setActive(false);
  }

  async function enterPage() {
    const revision = pageRevision;
    await osdSettings.loadOsdSettings();
    await loadMonitorOptions();
    await preferences.loadAppSettings();
    await loadCurrentAppVersion();
    // A late Settings load must never restart polling after navigation.
    if (revision !== pageRevision) return;
    preferences.syncAppSettingsUI(settingsStore.get());
    ensureAutoUpdateCheck();
    navigation.openSettingsPanel();
    renderAllSettingsSelectDropdowns();
    syncOsdAppearanceControls();
  }

  return {
    bindUi,
    enterPage,
    leavePage,
    loadMonitorOptions,
    loadOsdSettings: osdSettings.loadOsdSettings,
    applyOsdSettings: osdSettings.applyOsdSettings,
    loadAppSettings: preferences.loadAppSettings,
    syncAppSettingsUI: preferences.syncAppSettingsUI,
    checkForUpdates,
    installAvailableUpdate,
    applyUpdateStatus: updater.applyStatusEvent,
    activateSettingsSection: navigation.activateSettingsSection,
    syncAppearanceControls,
    dispose: () => {
      pageRevision++;
      lifetime.dispose();
      virtualAudio.dispose();
      cancelAnimationFrame(viewState.osdAppearanceRaf);
      viewState.osdPreviewResizeObserver?.disconnect();
    },
  };
}
