import {
  CAPTURE_ICON_DATA,
  SNIP_ICON_DATA,
  RECORD_ICON_DATA,
  HOTKEY_ICON_DATA,
  SOUNDBOARD_ICON_DATA,
  OPEN_APPLICATION_TARGET_ICON_DATA,
  AUTOHOTKEY_SCRIPT_ICON_DATA,
  PROFILE_SWITCH_ICON_DATA,
  TOGGLE_MUTE_ICON_DATA,
  WINDOW_FOCUS_ICON_DATA,
  SET_DEFAULT_DEVICE_ICON_DATA,
} from "../catalog_presentation.js";
import { BUILT_IN_TARGETS, actionPickerOption } from "../../../core/target_model.js";
import { focusableApplicationNames } from "./window_focus.js";
import {
  normalizeButtonActionOption as normalizeCanonicalButtonActionOption,
  pushUniqueAction,
} from "../selection_model.js";

const singleActions = new Map([
  ["hotkey-target", ["Hotkey", HOTKEY_ICON_DATA]],
  ["soundboard-target", ["Soundboard", SOUNDBOARD_ICON_DATA]],
  ["open-application-target", ["OpenApplication", OPEN_APPLICATION_TARGET_ICON_DATA]],
  ["autohotkey-script-target", ["RunAutoHotkeyScript", AUTOHOTKEY_SCRIPT_ICON_DATA]],
  ["profile-target", ["SwitchProfile", PROFILE_SWITCH_ICON_DATA]],
]);

export function createActionPolicy({
  callInvoke,
  t,
  integrationRequest,
  integrationOption,
  getHost,
  mediaActionOptions,
  includeValueAction,
  includeWindowFocusAction,
  targetIdentity,
}) {
  function normalizeButtonActionOption(action, targetOption, extra = {}) {
    return normalizeCanonicalButtonActionOption(action, targetOption, t, extra);
  }

  function valueActionOption(targetOption) {
    return actionPickerOption("Volume", t, targetOption?.icon_data || null, { value_kind: "percent" });
  }

  function addValueAction(actions, targetOption) {
    if (!includeValueAction || !targetOption?.__valueCapable) return;
    const option = valueActionOption(targetOption);
    if (actions.some((existing) => existing?.value === "Volume" && existing?.role === "value")) return;
    actions.unshift(option);
  }

  function captureActionOptions() {
    const icons = [CAPTURE_ICON_DATA, SNIP_ICON_DATA, RECORD_ICON_DATA];
    return BUILT_IN_TARGETS.CaptureControl.actions.map((action, index) =>
      actionPickerOption(action, t, icons[index]),
    );
  }

  async function collectIntegrationTargetOptions(handler, integrationId, controlType) {
    if (!handler || typeof handler.getTargetOptions !== "function") return [];
    const collected = [];
    const queue = [null];
    const seen = new Set();
    let guard = 0;
    while (queue.length > 0 && guard < 64) {
      guard += 1;
      const nav = queue.shift();
      const key = JSON.stringify(nav || null);
      if (seen.has(key)) continue;
      seen.add(key);
      let list;
      try {
        list = handler.getTargetOptions(integrationRequest(controlType, nav));
        if (typeof list?.then === "function") list = await list;
      } catch {
        continue;
      }
      if (!Array.isArray(list)) continue;
      list.forEach((raw) => {
        if (!raw || typeof raw !== "object") return;
        if (raw.nav) {
          queue.push(raw.nav);
          return;
        }
        if (!raw.target) return;
        collected.push(integrationOption(raw, handler, integrationId));
      });
    }
    return collected;
  }

  async function hydrateIntegrationActionsForTarget(targetOption, actions) {
    const integ = targetOption?.target?.Integration || targetOption?.target?.integration;
    if (!integ?.integration_id) return;
    const handler = getHost()?.getIntegration?.(integ.integration_id);
    if (!handler) return;
    const identity = targetIdentity(targetOption.target);
    const [buttonOptions, faderOptions] = await Promise.all([
      collectIntegrationTargetOptions(handler, integ.integration_id, "button"),
      includeValueAction
        ? collectIntegrationTargetOptions(handler, integ.integration_id, "fader")
        : Promise.resolve([]),
    ]);

    if (includeValueAction && faderOptions.some((option) => targetIdentity(option.target) === identity)) {
      targetOption.__valueCapable = true;
      addValueAction(actions, targetOption);
    }

    buttonOptions
      .filter((option) => targetIdentity(option.target) === identity)
      .forEach((option) => {
        option.buttonActions.forEach((action) => {
          pushUniqueAction(actions, normalizeButtonActionOption(action, option, { targetOption: option }));
        });
      });
  }

  async function loadMacroNavActionOptionsForDropdown(targetOption) {
    if (!includeValueAction || !targetOption?.macroActionNav || !targetOption?.integrationId) return [];
    const pluginHost = getHost();
    const handler = pluginHost?.getIntegration(targetOption.integrationId);
    if (!handler || typeof handler.getTargetOptions !== "function") return [];
    let sub;
    try {
      sub = handler.getTargetOptions(integrationRequest("button", targetOption.macroActionNav));
      if (typeof sub?.then === "function") sub = await sub;
    } catch {
      sub = [];
    }
    if (!Array.isArray(sub)) sub = [];
    const identity = targetIdentity(targetOption.target);
    const actions = [];
    for (const raw of sub) {
      if (!raw?.target || !Array.isArray(raw.buttonActions) || !raw.buttonActions.length) continue;
      const option = integrationOption(raw, handler, targetOption.integrationId, targetOption);
      if (targetIdentity(option.target) !== identity) continue;
      for (const action of option.buttonActions) {
        actions.push(normalizeButtonActionOption(action, option, { targetOption: option }));
      }
    }
    return actions;
  }

  async function buildActionOptionsForTargetOption(targetOption, { source = "selected" } = {}) {
    if (!targetOption) return [];
    const { kind } = targetOption;
    const single = singleActions.get(kind);
    if (single) return [actionPickerOption(single[0], t, single[1])];
    if (kind === "capture-control") return captureActionOptions();
    if (kind === "media-control") return mediaActionOptions();
    if (["master", "focus", "session", "application", "device"].includes(kind)) {
      const actions = [actionPickerOption("ToggleMute", t, TOGGLE_MUTE_ICON_DATA)];
      if (
        source === "selected" && includeWindowFocusAction &&
        (kind === "session" || kind === "application") &&
        (await focusableApplicationNames(callInvoke, [targetOption.value])).has(targetOption.value)
      ) {
        actions.push(actionPickerOption("FocusWindow", t, WINDOW_FOCUS_ICON_DATA));
      }
      if (includeValueAction) actions.push(valueActionOption(targetOption));
      if (kind === "device") {
        actions.push(actionPickerOption("SetDefaultDevice", t, SET_DEFAULT_DEVICE_ICON_DATA, {
          label: t("targets.action.setDefaultDevice"),
          description: t("targets.action.setDefaultDeviceHelp"),
        }));
      }
      return actions;
    }

    const actions = [];
    addValueAction(actions, targetOption);
    const perTarget = Array.isArray(targetOption.buttonActions) ? targetOption.buttonActions : [];
    const integration = targetOption?.target?.Integration || targetOption?.target?.integration;
    const handler = integration?.integration_id
      ? getHost()?.getIntegration?.(integration.integration_id)
      : null;
    const integrationActions = Array.isArray(handler?.buttonActions) ? handler.buttonActions : [];
    const appendActions = (options) =>
      options.forEach((action) =>
        pushUniqueAction(actions, normalizeButtonActionOption(action, targetOption)),
      );
    // Menus honor the plugin's per-target override. A selected macro target
    // combines all declared actions and hydrates navigation on demand.
    appendActions(source === "menu" && perTarget.length === 0 ? integrationActions : perTarget);
    const navActions = await loadMacroNavActionOptionsForDropdown(targetOption);
    navActions.forEach((action) => pushUniqueAction(actions, action));
    if (source === "selected") {
      await hydrateIntegrationActionsForTarget(targetOption, actions);
      appendActions(integrationActions);
    }
    return actions;
  }

  return { buildActionOptionsForTargetOption };
}
