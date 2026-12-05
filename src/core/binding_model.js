import {
  normalizeHotkeyMapping,
  normalizeOpenApplicationMapping,
  normalizeAutoHotkeyScriptMapping,
} from "./action_mappings.js";
export {
  normalizeHotkeyKeyFromEvent,
  buildHotkeyMappingFromEvent,
  normalizeHotkeyMapping,
  normalizeOpenApplicationMapping,
  normalizeAutoHotkeyScriptMapping,
} from "./action_mappings.js";
import { normalizeRelativeFormat } from "./relative_midi.js";
import { normalizeFaderOutputs, normalizeFeedbackMode } from "./fader_outputs.js";
export {
  normalizeRelativeFormat,
  decodeRelativeTwosComplement,
  decodeRelativeBinaryOffset,
  decodeRelativeSignMagnitude,
  updateRelativeAutoDetection,
  detectRelativeFormatAuto,
  decodeRelativeDeltaAutoFallback,
  decodeRelativeDelta,
} from "./relative_midi.js";
import { normalizeFaderCurve, presetCurvePoints, normalizeCustomCurvePoints } from "./fader_curves.js";
export {
  normalizeFaderCurve,
  presetCurvePoints,
  normalizeCustomCurvePoints,
  applyCustomFaderCurve,
  applyFaderCurve,
} from "./fader_curves.js";
import { ACTION_CATALOG } from "./target_model.js";
import { MEDIA_ACTIONS, isTargetAssigned, isTargetComplete } from "./target_model.js";

export const MACRO_MAX_TOP_LEVEL_STEPS = 25;
export const MACRO_MAX_PARALLEL_STEPS = 8;
export const MACRO_MAX_WAIT_MS = 60000;

const MACRO_ACTION_STATES = new Set(["Default", "Toggle", "On", "Off", "Mute", "Unmute"]);
const MACRO_ACTION_ROLES = new Set(["value", "command", "state", "momentary"]);
const MACRO_ACTIONS = new Set(
  Object.keys(ACTION_CATALOG).filter((action) => ACTION_CATALOG[action].macroAllowed !== false),
);

export function normalizeMacroName(raw) {
  return String(raw || "")
    .trim()
    .slice(0, 80);
}

export function getBindingTargets(binding) {
  if (!binding || typeof binding !== "object") return [];
  if (Array.isArray(binding.targets) && binding.targets.length > 0) {
    const normalized = binding.targets.filter(Boolean).filter((t) => t !== "Unset");
    if (normalized.length > 0) return normalized;
  }
  if (binding.target != null) {
    return [binding.target];
  }
  return [];
}

export function setBindingTargets(binding, targets) {
  if (!binding || typeof binding !== "object") return;
  const normalized = Array.isArray(targets) ? targets.filter(Boolean) : [];
  if (normalized.length === 0) normalized.push("Unset");
  binding.targets = normalized;
  binding.target = normalized[0] || "Unset";
}

export function getPrimaryBindingTarget(binding) {
  return getBindingTargets(binding)[0] || "Unset";
}

export function bindingHasIntegrationTarget(binding) {
  return getBindingTargets(binding).some((target) => {
    const integ = target?.Integration || target?.integration;
    return Boolean(integ && typeof integ === "object" && integ.integration_id);
  });
}

export function normalizeControlKind(raw) {
  const value = String(raw || "Auto");
  return value === "Button" || value === "Continuous" ? value : "Auto";
}

function normalizeMidiMapping(raw, { indicator = false, allowPitchBendIndicator = false, led = false } = {}) {
  if (!raw || typeof raw !== "object") return null;
  const deviceId = String(raw.device_id || "").trim();
  if (!deviceId) return null;
  const msgType = String(raw.msg_type || "ControlChange");
  if (led && msgType === "ChannelPressure") {
    return {
      ...raw,
      device_id: deviceId,
      msg_type: msgType,
      channel: 0,
      controller: Math.min(7, Math.max(0, Math.trunc(Number(raw.controller) || 0))),
    };
  }
  const pitchBendAllowed = indicator && allowPitchBendIndicator && msgType === "PitchBend";
  if (indicator && msgType !== "ControlChange" && msgType !== "Note" && !pitchBendAllowed) {
    return null;
  }
  const safeMsgType =
    msgType === "Note" || msgType === "PitchBend" || msgType === "ProgramChange" ? msgType : "ControlChange";
  const channel = Math.min(15, Math.max(0, Math.trunc(Number(raw.channel) || 0)));
  const controller =
    indicator && safeMsgType === "PitchBend"
      ? 0
      : Math.min(127, Math.max(0, Math.trunc(Number(raw.controller) || 0)));
  const indicatorMsgType =
    safeMsgType === "Note" || safeMsgType === "PitchBend" ? safeMsgType : "ControlChange";
  return {
    ...raw,
    device_id: deviceId,
    channel,
    controller,
    msg_type: indicator ? indicatorMsgType : safeMsgType,
    control_kind: normalizeControlKind(raw.control_kind),
    mode: raw.mode === "Relative" ? "Relative" : "Absolute",
    deadzone: Number.isFinite(Number(raw.deadzone)) ? Number(raw.deadzone) : 0,
    debounce_ms: Number.isFinite(Number(raw.debounce_ms)) ? Number(raw.debounce_ms) : 0,
    mute_behavior: raw.mute_behavior === "SetFromValue" ? "SetFromValue" : "ToggleOnPress",
  };
}

export function normalizeBindingIndicator(raw, isFader, { coerceType = false } = {}) {
  // Editable drafts display an unsupported indicator type as CC; persisted inputs use strict validation.
  if (coerceType && raw && typeof raw === "object") {
    const type = raw.msg_type;
    if (type !== "Note" && !(isFader && type === "PitchBend")) raw = { ...raw, msg_type: "ControlChange" };
  }
  const mapping = normalizeMidiMapping(raw, { indicator: true, allowPitchBendIndicator: isFader });
  if (mapping && isFader) mapping.control_kind = "Continuous";
  return mapping;
}

export function bindingLooksLikeButton(binding) {
  const controlKind = normalizeControlKind(binding?.control_kind);
  if (controlKind === "Button") return true;
  if (controlKind === "Continuous") return false;
  return binding?.control?.msg_type === "Note" || binding?.control?.msg_type === "ProgramChange";
}

function integrationFromTarget(target) {
  return target?.Integration || target?.integration || null;
}

function isMacroTarget(target) {
  return target === "Macro";
}

function isSoundboardTarget(target) {
  return target === "Soundboard";
}

function mappedButtonLightTargetComplete(binding) {
  const targets = getBindingTargets(binding);
  const action = String(binding?.action || "");
  if (action === "OpenApplication") {
    return (
      targets.some((target) => target === "OpenApplication") &&
      Boolean(String(normalizeOpenApplicationMapping(binding?.open_application)?.path || "").trim())
    );
  }
  if (action === "RunAutoHotkeyScript") {
    return (
      targets.some((target) => target === "AutoHotkeyScript") &&
      Boolean(String(normalizeAutoHotkeyScriptMapping(binding?.autohotkey_script)?.path || "").trim())
    );
  }
  if (action === "Hotkey") {
    return (
      targets.some((target) => target === "Hotkey") &&
      Boolean(normalizeHotkeyMapping(binding?.hotkey)?.keys?.length)
    );
  }
  if (action === "Macro") {
    return targets.some(isMacroTarget) && normalizeMacroSteps(binding?.macro_steps).length > 0;
  }
  if (MEDIA_ACTIONS.includes(action)) {
    return targets.some((target) => target === "MediaControl");
  }
  if (action === "FocusWindow") {
    return targets.some((target) => {
      const app = target?.Application || target?.application;
      return Boolean(String(app?.name || "").trim());
    });
  }
  if (action === "FullScreenshot" || action === "SnipScreenshot" || action === "ToggleScreenRecording") {
    return targets.some((target) => target === "CaptureControl");
  }
  if (action === "SetDefaultDevice") {
    return targets.some((target) =>
      Boolean(String((target?.Device || target?.device)?.device_id || "").trim()),
    );
  }
  if (action === "Soundboard") {
    return targets.some(isSoundboardTarget) && Boolean(normalizeSoundboardMapping(binding?.soundboard));
  }
  if (action === "SwitchProfile") {
    return targets.some((target) => Boolean(String((target?.Profile || target?.profile)?.name || "").trim()));
  }
  return targets.some(isTargetComplete);
}

function mappedButtonLightVisualActive(binding) {
  const targets = getBindingTargets(binding);
  if (!targets.some(isTargetAssigned)) return false;
  return mappedButtonLightTargetComplete(binding);
}

export function bindingFeedbackEnabled(binding) {
  return binding?.feedback_enabled !== false;
}

export function mappedButtonLightFeedbackValue(binding) {
  if (
    !bindingFeedbackEnabled(binding) ||
    !bindingLooksLikeButton(binding) ||
    effectiveButtonLightMode(binding) !== "MappedWhenAssigned"
  ) {
    return null;
  }
  return mappedButtonLightVisualActive(binding) ? 1 : 0;
}

function integrationVisualBehavior(integration) {
  if (!integration || typeof integration !== "object") return null;
  const integrationId = String(integration.integration_id || "").toLowerCase();
  const kind = String(integration.kind || "").toLowerCase();
  const data = integration.data || {};
  const actionKind = String(data.action_kind || "").toLowerCase();
  if (actionKind === "stateful") return "stateful";
  if (actionKind === "momentary") return "momentary";
  if (integrationId === "obs" && kind === "action") {
    return String(data.action || "").startsWith("Toggle") ? "stateful" : "momentary";
  }
  if (integrationId === "obs" && (kind === "scene" || kind === "media")) {
    return "momentary";
  }
  return null;
}

export function buttonVisualBehavior(binding) {
  if (!bindingLooksLikeButton(binding)) return null;

  const action = String(binding?.action || "");
  const targets = getBindingTargets(binding);
  if (!targets.some(isTargetAssigned)) return "momentary";
  if (action === "Macro") return "momentary";
  if (action === "ToggleMute" || action === "ToggleEffect") return "stateful";

  let momentaryIntegration = false;
  for (const target of targets) {
    const behavior = integrationVisualBehavior(integrationFromTarget(target));
    if (behavior === "stateful") return "stateful";
    if (behavior === "momentary") momentaryIntegration = true;
  }
  if (momentaryIntegration) return "momentary";

  if (action === "SetMainOutputDevice") return "momentary";
  return "momentary";
}

function activeFromNumeric(value) {
  if (value == null) return null;
  const next = Number(value);
  if (!Number.isFinite(next)) return null;
  return next > 0.5;
}

function activeFromInputValue(value) {
  if (value == null) return null;
  const next = Number(value);
  if (!Number.isFinite(next)) return null;
  return next > 0;
}

function activeFromStateValue(value) {
  if (typeof value === "boolean") return value;
  return activeFromNumeric(value);
}

export function resolveButtonVisualActive(binding, options = {}) {
  if (!bindingFeedbackEnabled(binding)) return false;
  const behavior = buttonVisualBehavior(binding);
  if (!behavior) return false;

  const lightMode = effectiveButtonLightMode(binding);
  if (lightMode === "MappedWhenAssigned") {
    return mappedButtonLightVisualActive(binding);
  }

  const inputActive = activeFromInputValue(options.inputValue) === true;
  const stateActive = behavior === "stateful" ? activeFromStateValue(options.stateValue) : null;
  const muteState =
    typeof options.muted === "boolean"
      ? options.muted
      : typeof options.fallbackMuted === "boolean"
        ? options.fallbackMuted
        : null;
  const effectiveState =
    stateActive ??
    (behavior === "stateful" && String(binding?.action || "") === "ToggleMute" ? muteState : null);

  if (lightMode === "Pressed") {
    return inputActive;
  }
  if (lightMode === "InvertState") {
    return effectiveState != null ? !effectiveState : !inputActive;
  }

  return effectiveState != null ? effectiveState : inputActive;
}

export function normalizeMacroActionState(raw) {
  const value = String(raw || "Default");
  return MACRO_ACTION_STATES.has(value) ? value : "Default";
}

function normalizeMacroActionRole(raw) {
  const value = String(raw || "")
    .trim()
    .toLowerCase();
  return MACRO_ACTION_ROLES.has(value) ? value : null;
}

function normalizeMacroActionText(raw) {
  const value = String(raw || "").trim();
  return value ? value.slice(0, 80) : null;
}

function normalizeMacroTargets(rawTargets) {
  const targets = Array.isArray(rawTargets) ? rawTargets : [];
  return targets.filter((target) => isTargetAssigned(target) && !isMacroTarget(target) && !isSoundboardTarget(target));
}

function normalizeMacroActionFields(step, { draft = false } = {}) {
  if (!step || typeof step !== "object") return null;
  const rawAction = String(step.action || (draft ? "" : "Volume"));
  const nestedSpecialAction = rawAction === "Macro" || rawAction === "Soundboard";
  const validAction = !nestedSpecialAction && MACRO_ACTIONS.has(rawAction);
  if (!draft && !validAction) return null;

  const action = validAction ? rawAction : "Volume";
  const targets = draft && nestedSpecialAction ? [] : normalizeMacroTargets(step.targets);
  if (!draft && targets.length === 0) return null;

  const value = Number(step.value);
  const normalized = {
    action,
    targets,
    value: Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null,
    state: normalizeMacroActionState(step.state),
    action_role: normalizeMacroActionRole(step.action_role ?? step.actionRole),
    action_label: normalizeMacroActionText(step.action_label ?? step.actionLabel),
    value_kind: normalizeMacroActionText(step.value_kind ?? step.valueKind),
    hotkey: normalizeHotkeyMapping(step.hotkey),
    open_application: normalizeOpenApplicationMapping(step.open_application),
    autohotkey_script: normalizeAutoHotkeyScriptMapping(step.autohotkey_script),
  };

  if (normalized.value == null) delete normalized.value;
  if (!normalized.action_role) delete normalized.action_role;
  if (!normalized.action_label) delete normalized.action_label;
  if (!normalized.value_kind) delete normalized.value_kind;
  if (!normalized.hotkey) delete normalized.hotkey;
  if (!normalized.open_application) delete normalized.open_application;
  if (!normalized.autohotkey_script) delete normalized.autohotkey_script;
  return normalized;
}

export function normalizeMacroActionStep(step) {
  return normalizeMacroActionFields(step);
}

function normalizeMacroDraftActionStep(step) {
  return normalizeMacroActionFields(step, { draft: true });
}

function normalizeMacroStepMode(step, { draft = false } = {}) {
  if (!step || typeof step !== "object") return null;
  const kind = String(step.kind || "action");
  if (kind === "wait") {
    const durationMs = Math.round(Number(step.duration_ms ?? step.durationMs ?? 0));
    return {
      kind: "wait",
      duration_ms: Math.min(MACRO_MAX_WAIT_MS, Math.max(0, Number.isFinite(durationMs) ? durationMs : 0)),
    };
  }
  if (kind === "parallel") {
    const normalizeAction = draft ? normalizeMacroDraftActionStep : normalizeMacroActionStep;
    const steps = (Array.isArray(step.steps) ? step.steps : [])
      .map(normalizeAction)
      .filter(Boolean)
      .slice(0, MACRO_MAX_PARALLEL_STEPS);
    return draft || steps.length > 0 ? { kind: "parallel", steps } : null;
  }
  const actionStep = draft ? normalizeMacroDraftActionStep(step) : normalizeMacroActionStep(step);
  return actionStep ? { kind: "action", ...actionStep } : null;
}

export function normalizeMacroStep(step) {
  return normalizeMacroStepMode(step);
}

export function normalizeMacroSteps(steps) {
  return (Array.isArray(steps) ? steps : [])
    .map(normalizeMacroStep)
    .filter(Boolean)
    .slice(0, MACRO_MAX_TOP_LEVEL_STEPS);
}

export function normalizeMacroDraftStep(step) {
  return normalizeMacroStepMode(step, { draft: true });
}

export function normalizeMacroDraftSteps(steps) {
  return (Array.isArray(steps) ? steps : [])
    .map(normalizeMacroDraftStep)
    .filter(Boolean)
    .slice(0, MACRO_MAX_TOP_LEVEL_STEPS);
}

export function normalizeBinding(binding) {
  if (!binding || typeof binding !== "object") return binding;
  const out = { ...binding };
  out.feedback_enabled = out.feedback_enabled !== false;
  out.led_enabled = out.led_enabled === true;
  out.led_control = normalizeMidiMapping(out.led_control, { indicator: true, led: true });
  if (Array.isArray(out.additional_outputs)) out.additional_outputs = normalizeFaderOutputs(out.additional_outputs, normalizeMidiMapping);
  out.feedback_mode = normalizeFeedbackMode(out.feedback_mode);
  const preferredSpecial = out.action === "Macro" || out.action === "Soundboard" ? out.action : null;
  let selectedSpecial = null;
  const normalizedTargets = getBindingTargets(out).filter((target) => {
    if (!isMacroTarget(target) && !isSoundboardTarget(target)) return true;
    if (preferredSpecial && target !== preferredSpecial) return false;
    if (selectedSpecial) return false;
    selectedSpecial = target;
    return true;
  });
  if (preferredSpecial && !selectedSpecial) {
    normalizedTargets.push(preferredSpecial);
    selectedSpecial = preferredSpecial;
  }
  setBindingTargets(out, normalizedTargets);
  out.macro_name = normalizeMacroName(out.macro_name);
  out.mode = out.mode === "Relative" ? "Relative" : "Absolute";
  out.relative_format = normalizeRelativeFormat(out.relative_format);
  out.fader_curve = normalizeFaderCurve(out.fader_curve);
  out.custom_curve = normalizeCustomCurvePoints(out.custom_curve);
  if (out.custom_curve.length < 2) {
    out.custom_curve = presetCurvePoints(out.fader_curve);
  }
  out.mute_behavior = out.mute_behavior === "SetFromValue" ? "SetFromValue" : "ToggleOnPress";
  if (out.mute_control && typeof out.mute_control === "object") {
    out.mute_control = normalizeMidiMapping(out.mute_control);
  }
  if (Array.isArray(out.modifiers)) {
    out.modifiers = out.modifiers
      .filter((item) => item && ["Mute", "Solo", "Assign"].includes(item.kind))
      .map((item, index) => ({
        id: String(item.id || `modifier-${index}`),
        kind: item.kind,
        control: normalizeMidiMapping(item.control),
        assign_mode: ["Replace", "Clear"].includes(item.assign_mode)
          ? item.assign_mode
          : "Add",
      }))
      .filter((item) => item.control);
  }
  out.indicator_control = normalizeBindingIndicator(out.indicator_control, !bindingLooksLikeButton(out));
  if (out.assign_mode !== "Replace" && out.assign_mode !== "Clear") out.assign_mode = "Add";
  normalizeButtonLightFields(out);
  delete out.toggle_mute_light_mode;
  if (!out.hotkey || typeof out.hotkey !== "object") out.hotkey = null;
  out.open_application = normalizeOpenApplicationMapping(out.open_application);
  out.autohotkey_script = normalizeAutoHotkeyScriptMapping(out.autohotkey_script);
  out.soundboard = normalizeSoundboardMapping(out.soundboard);
  if (selectedSpecial !== "Soundboard") out.soundboard = null;
  if (selectedSpecial !== "Macro") {
    out.macro_name = "";
    out.macro_steps = [];
  }
  out.macro_steps =
    out.action === "Macro" || getBindingTargets(out).some(isMacroTarget)
      ? normalizeMacroDraftSteps(out.macro_steps)
      : normalizeMacroSteps(out.macro_steps);
  return out;
}

export function normalizeSoundboardMapping(raw) {
  if (!raw || typeof raw !== "object") return null;
  const path = String(raw.path || "").trim();
  if (!path) return null;
  const pathParts = path.split(/[\\/]/);
  const fallbackDisplay = pathParts[pathParts.length - 1] || path;
  const startRaw = Math.round(Number(raw.trim_start_ms ?? raw.trimStartMs ?? 0));
  const start = Math.max(0, Number.isFinite(startRaw) ? startRaw : 0);
  const endRaw = raw.trim_end_ms ?? raw.trimEndMs;
  const parsedEnd = endRaw == null ? null : Math.round(Number(endRaw));
  const end = parsedEnd == null || !Number.isFinite(parsedEnd) ? null : Math.max(start + 1, parsedEnd);
  const volumeRaw = Number(raw.volume);
  const speedRaw = Number(raw.speed);
  const outputDeviceId = String(raw.output_device_id ?? raw.outputDeviceId ?? "").trim();
  const outputDeviceDisplay = String(raw.output_device_display ?? raw.outputDeviceDisplay ?? "").trim();
  const sendToMonitorRaw = raw.send_to_monitor ?? raw.sendToMonitor;
  const sendToVirtualMicRaw = raw.send_to_virtual_mic ?? raw.sendToVirtualMic;
  let sendToMonitor = sendToMonitorRaw == null ? true : Boolean(sendToMonitorRaw);
  const sendToVirtualMic = sendToVirtualMicRaw == null ? false : Boolean(sendToVirtualMicRaw);
  if (!sendToMonitor && !sendToVirtualMic) sendToMonitor = true;
  return {
    path,
    display: String(raw.display || "").trim() || fallbackDisplay,
    trim_start_ms: start,
    trim_end_ms: end,
    volume: Number.isFinite(volumeRaw) ? Math.min(1, Math.max(0, volumeRaw)) : 1,
    speed: Number.isFinite(speedRaw) ? Math.min(2, Math.max(0.5, speedRaw)) : 1,
    output_device_id: outputDeviceId || null,
    output_device_display: outputDeviceId ? outputDeviceDisplay || null : null,
    send_to_monitor: sendToMonitor,
    send_to_virtual_mic: sendToVirtualMic,
  };
}

export function normalizeButtonLightBehavior(raw) {
  const value = String(raw || "FollowState");
  if (value === "FollowState" || value === "InvertState" || value === "Pressed") {
    return value;
  }
  return "FollowState";
}

export function effectiveButtonLightMode(binding) {
  const rawMode = String(binding?.button_light_mode || "Activity");
  if (rawMode === "MappedWhenAssigned") return "MappedWhenAssigned";
  if (rawMode === "FollowState" || rawMode === "InvertState" || rawMode === "Pressed") {
    return rawMode;
  }
  return normalizeButtonLightBehavior(binding?.button_light_behavior);
}

export function normalizeButtonLightFields(binding) {
  if (!binding || typeof binding !== "object") return binding;
  const rawMode = String(binding.button_light_mode || "Activity");
  if (rawMode === "MappedWhenAssigned") {
    binding.button_light_mode = "MappedWhenAssigned";
    binding.button_light_behavior = normalizeButtonLightBehavior(binding.button_light_behavior);
  } else if (rawMode === "FollowState" || rawMode === "InvertState" || rawMode === "Pressed") {
    binding.button_light_mode = "Activity";
    binding.button_light_behavior = rawMode;
  } else {
    binding.button_light_mode = "Activity";
    binding.button_light_behavior = normalizeButtonLightBehavior(binding.button_light_behavior);
  }
  return binding;
}
