import { createTargetDropdown } from "./controllers/target_dropdown.js";
import { createDiscovery } from "./controllers/discovery.js";
import { createPanel } from "./controllers/panel.js";
import { createPanelMetadata } from "./controllers/panel_metadata.js";
import { createIcons } from "./controllers/icons.js";
import { createApplicationTargets } from "./controllers/application_targets.js";
import { createBrightness } from "./controllers/brightness.js";
import { createApplicationEditor } from "./controllers/application_editor.js";

export function createTargetsFeature(dependencies) {
  const { invoke, i18n, dom } = dependencies;
  const elements = dom && typeof dom === "object" ? dom : {};
  const callInvoke = typeof invoke === "function" ? invoke : null;
  const t = (key, params = {}) =>
    i18n && typeof i18n.t === "function" ? i18n.t(key, params) : String(key || "");
  const optional = (fn, fallback) => typeof fn === "function" ? fn : fallback;
  const services = {
    ...dependencies, elements, callInvoke, t,
    getHost: optional(dependencies.getPluginHost, () => null),
    getSess: optional(dependencies.getSessions, () => []),
    getPlayback: optional(dependencies.getPlaybackDevices, () => []),
    getRecording: optional(dependencies.getRecordingDevices, () => []),
    normalizeKey: optional(dependencies.normalizeSessionKey, () => ""),
    targetKey: optional(dependencies.integrationTargetKey, () => ""),
    resolveDisplay: optional(dependencies.resolveOsdTarget, () => null),
  };

  function integrationRequest(controlType, nav) {
    return {
      sessions: services.getSess(),
      playbackDevices: services.getPlayback(),
      recordingDevices: services.getRecording(),
      controlType, nav,
    };
  }

  function integrationOption(raw, handler, integrationId, fallback) {
    return {
      label: raw.label || fallback?.label || t("targets.integrationTarget"),
      icon_data: raw.icon_data || fallback?.icon_data || handler?.icon_data || null,
      kind: raw.kind || "integration-target",
      value: services.targetKey(raw.target?.Integration || raw.target?.integration || {}),
      target: raw.target,
      category: raw.category || "integrations",
      integrationId,
      buttonActions: Array.isArray(raw.buttonActions) ? raw.buttonActions : [],
    };
  }

  const panelState = {
    activeTargetPanelSelect: null,
    activeTargetPanelBack: null,
    activeTargetPanelIntegrationId: null,
    activeTargetPanelRefresh: null,
  };

  const discovery = {
    brightnessMonitors: [],
    brightnessMonitorRequest: null,
  };

  let uiBound = false;

  function onTargetPanelClick(event) {
    if (event.target === elements.targetPanel) closeTargetPanel();
  }

  function onTargetPanelKeydown(event) {
    if (
      event.key !== "Escape" ||
      !elements.targetPanel ||
      elements.targetPanel.classList.contains("hidden")
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    closeTargetPanel();
  }

  function onIntegrationTargetsChanged(event) {
    const integrationId = String(event?.detail?.integrationId || event?.detail?.integration_id || "");
    if (!integrationId || integrationId !== panelState.activeTargetPanelIntegrationId) return;
    panelState.activeTargetPanelRefresh?.();
  }

  function bindUi() {
    if (uiBound) return;
    uiBound = true;
    elements.targetPanel?.addEventListener("click", onTargetPanelClick);
    elements.targetPanelClose?.addEventListener("click", closeTargetPanel);
    window.addEventListener("keydown", onTargetPanelKeydown, true);
    window.addEventListener("midimaster:integration-targets-changed", onIntegrationTargetsChanged);
  }

  function start() {
    return refreshBrightnessMonitors();
  }

  function dispose() {
    if (!uiBound) return;
    uiBound = false;
    elements.targetPanel?.removeEventListener("click", onTargetPanelClick);
    elements.targetPanelClose?.removeEventListener("click", closeTargetPanel);
    window.removeEventListener("keydown", onTargetPanelKeydown, true);
    window.removeEventListener("midimaster:integration-targets-changed", onIntegrationTargetsChanged);
    closeTargetPanel();
  }

  const { refreshBrightnessMonitors, buildMonitorBrightnessOptions } = createBrightness({
    callInvoke, discovery, t,
  });
  const application = createApplicationTargets(services);
  const icons = createIcons(services);
  const panel = createPanel({
    elements, t, panelState, createTargetIcon: icons.createTargetIcon, ...createPanelMetadata({ elements, t }),
  });
  const { closeTargetPanel, openTargetPanel } = panel;
  const { buildTargetOptions } = createDiscovery({ ...services, processTagForSession: application.processTagForSession });
  const { openApplicationEditor } = createApplicationEditor({
    elements, t, ...panel, pickOpenApplication: application.pickOpenApplication,
  });
  const { buildTargetSelect } = createTargetDropdown({
    ...services, ...application, ...icons, ...panel, openApplicationEditor,
    buildTargetOptions, refreshBrightnessMonitors, buildMonitorBrightnessOptions, integrationRequest, integrationOption,
  });

  return {
    bindUi,
    start,
    dispose,
    closeTargetMenus: icons.closeTargetMenus,
    createTargetIcon: icons.createTargetIcon,
    openTargetPanel,
    closeTargetPanel,
    buildTargetOptions,
    buildMonitorBrightnessOptions,
    buildTargetSelect,
  };
}
