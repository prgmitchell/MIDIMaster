import { PREFERENCE_TOGGLES } from "../features/settings/fields.js";

const aliases = {
  ...Object.fromEntries(PREFERENCE_TOGGLES.map(({ id, ref }) => [id, ref])),
  "midi-device": "midiSelect",
  "midi-output-device": "midiOutputSelect",
  "profiles-dropdown": "profileDropdown",
  "bindings": "bindingsContainer",
  "binding-search": "bindingSearchInput",
  "binding-config-led-section": "bindingConfigOutputLedSettings",
  "osd-enabled": "osdEnabledToggle",
  "osd-monitor": "osdMonitorSelect",
  "osd-label-mode": "osdLabelModeSelect",
  "osd-style": "osdStyleSelect",
  "osd-transparency": "osdTransparencyInput",
  "osd-scale": "osdScaleInput",
  "open-logs-folder": "openLogsFolderButton",
  "reset-app-data": "resetAppDataButton",
  "check-for-updates": "checkForUpdatesButton",
  "volume-osd": "osd",
};

// Each group shares an HTML id prefix. Most element references use its camel-case spelling.
const groups = {
  "binding-config-preview-": `
    learn-shell learn-button learn-indicator learn-status target-icon target-label target-tags
    fill thumb button button-face button-label value status main-midi midi-value`,
  "binding-config-curve-preset-": `
    root button menu search list save form form-title name form-save form-cancel`,
  "binding-config-soundboard-": `
    section file status replace preview playback-time waveform start end start-time end-time
    selection-time volume volume-value speed speed-value output monitor virtual-mic-option
    virtual-mic-help virtual-mic`,
  "binding-config-feedback-": `
    output-section output-custom mode msg-type channel controller learn clear`,
  "binding-config-macro-": `
    summary-section summary edit section list add-action add-wait add-parallel`,
  "binding-config-indicator-": `
    custom msg-type channel controller learn clear`,
  "binding-config-": `
    panel back title close cancel save modifiers-section modifiers-list modifier-add
    modifier-menu name button-light-section button-light-select-row button-light-select
    button-learn-section button-learn-button button-learn-indicator button-learn-status
    curve-section outputs-section outputs-list output-add output-menu led-section led-help
    led-msg-type led-channel led-controller curve-cards curve-help custom-reset`,
  "binding-": `
    add-footer-button type-filter search density-toggle`,
  "learn-panel-": `
    title message spinner actions cancel confirm close`,
  "virtual-audio-": `
    panel install update update-notice repair problem-repair remove restart restart-later
    copy-diagnostics enabled routing-error input-device microphone-gain microphone-gain-value
    soundboard-gain soundboard-gain-value microphone-meter soundboard-meter output-meter
    limiter-meter limiter-value driver-version service-status endpoint-status problem-message`,
  "alert-": `
    overlay title message close secondary cancel ok`,
  "connections-": `
    button panel panel-close sidebar content`,
  "": `
    midi-device midi-output-device midi-status profiles-dropdown profile-toggle profile-current
    profile-list bindings main-screen target-panel target-panel-list target-panel-title
    target-panel-close target-panel-back learn-panel topbar-update-button settings-panel
    settings-panel-close osd-enabled osd-monitor osd-label-mode osd-style osd-transparency
    osd-transparency-value osd-scale osd-scale-value osd-position-picker start-with-windows
    start-in-tray minimize-to-tray exit-to-tray language-select auto-check-updates-button
    midi-device-inventory-consent-toggle open-logs-folder reset-app-data check-for-updates
    settings-update-status update-current-version update-latest-version sidebar-app-version
    volume-osd`,
};

/** Public DOM reference names and their element IDs. */
export const DOM_REF_IDS = Object.freeze(Object.fromEntries(
  Object.entries(groups).flatMap(([prefix, names]) => names.trim().split(/\s+/).map((name) => {
    const id = prefix + name;
    const key = aliases[id] ?? id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    return [key, id];
  })),
));

function selectRefs(refs, { prefixes = [], keys = [] }) {
  const namedKeys = new Set(keys);
  return Object.fromEntries(
    Object.entries(refs).filter(([key]) => (
      namedKeys.has(key) || prefixes.some((prefix) => key.startsWith(prefix))
    )),
  );
}

function findIdRefs(documentSource) {
  return Object.fromEntries(
    Object.entries(DOM_REF_IDS).map(([key, id]) => [key, documentSource.getElementById(id)]),
  );
}

/**
 * Creates feature-scoped DOM namespaces.
 * @param {Document} [documentSource]
 */
export function createDomRefs(documentSource = document) {
  const all = {
    ...findIdRefs(documentSource),
    appShell: documentSource.querySelector(".app-shell"),
    sidebarNav: documentSource.querySelector(".sidebar-nav"),
    appPages: Array.from(documentSource.querySelectorAll("[data-page-panel]")),
    appNavItems: Array.from(documentSource.querySelectorAll("[data-page]")),
  };

  return {
    shell: selectRefs(all, {
      prefixes: ["app", "sidebar"],
      keys: ["mainScreen", "osd"],
    }),
    bindings: selectRefs(all, {
      prefixes: ["binding", "learn"],
      keys: ["mainScreen"],
    }),
    targets: selectRefs(all, { prefixes: ["target"] }),
    midi: selectRefs(all, {
      prefixes: ["midi", "learn"],
      keys: ["mainScreen", "bindingAddFooterButton"],
    }),
    profiles: selectRefs(all, { prefixes: ["profile"] }),
    settings: selectRefs(all, {
      prefixes: ["settings", "osd", "virtualAudio"],
      keys: [
        "topbarUpdateButton",
        ...PREFERENCE_TOGGLES.map(({ ref }) => ref),
        "languageSelect",
        "midiDeviceInventoryConsentToggle",
        "openLogsFolderButton",
        "resetAppDataButton",
        "checkForUpdatesButton",
        "updateCurrentVersion",
        "updateLatestVersion",
        "sidebarAppVersion",
      ],
    }),
    connections: selectRefs(all, { prefixes: ["connections"] }),
    alerts: selectRefs(all, { prefixes: ["alert"] }),
  };
}
