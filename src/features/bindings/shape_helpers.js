import {
  bindingLooksLikeButton as effectiveIsButton,
  isMacroTarget,
  isSoundboardTarget,
  normalizeMuteBehavior,
  presetCurvePoints,
  applyCustomFaderCurve,
  applyFaderCurve,
  getBindingTargets,
  normalizeButtonLightFields,
  normalizeCustomCurvePoints,
  normalizeFaderCurve,
  normalizeBindingIndicator,
  normalizeMacroName,
  normalizeMacroDraftSteps,
  normalizeMacroSteps,
  normalizeRelativeFormat,
  normalizeSoundboardMapping,
  setBindingTargets,
} from "../../core/binding_model.js";

export { normalizeControlKind } from "../../core/binding_model.js";

export { effectiveIsButton, isMacroTarget, isSoundboardTarget, normalizeMuteBehavior };

export function muteBehaviorLabel(raw) {
  return normalizeMuteBehavior(raw) === "SetFromValue" ? "Match" : "Toggle";
}

export function muteBehaviorTooltip(raw) {
  return normalizeMuteBehavior(raw) === "SetFromValue"
    ? "Match: for latched buttons, toggle mute whenever the button changes between off and on states."
    : "Toggle: each button press flips mute on or off; button release does nothing.";
}

export function buttonModeValue(binding) {
  return normalizeMuteBehavior(binding?.mute_behavior) === "SetFromValue" ? "button_match" : "button_toggle";
}

export function modeTooltip(raw) {
  if (raw === "button_match") {
    return muteBehaviorTooltip("SetFromValue");
  }
  if (raw === "button_toggle") {
    return muteBehaviorTooltip("ToggleOnPress");
  }
  return "";
}

export function assignModeTooltip(raw) {
  if (raw === "Replace") {
    return "Replace: assigning a focused app replaces the current target list.";
  }
  if (raw === "Clear") {
    return "Clear: removes all targets; when empty, assigns the focused app.";
  }
  return "Add: assigning a focused app appends it to the current target list.";
}

export function defaultCustomCurve() {
  return presetCurvePoints("Custom");
}

export function normalizeCustomCurve(points) {
  const normalized = normalizeCustomCurvePoints(points);
  if (normalized.length < 2) {
    return defaultCustomCurve();
  }
  return normalized;
}

export function customCurvePoints(binding) {
  return normalizeCustomCurve(binding?.custom_curve);
}

export { customCurvePoints as curveEditorPoints };

export function cloneBindingDraft(binding) {
  if (!binding || typeof binding !== "object") return null;
  const clone = JSON.parse(JSON.stringify(binding));
  ensureBindingShape(clone);
  ensureAuxShape(clone);
  return clone;
}

export function curveHelpText(curve) {
  const current = normalizeFaderCurve(curve);
  if (current === "Exponential") {
    return "Exponential response. Small movements rise faster for more sensitivity near the bottom of the throw.";
  }
  if (current === "Logarithmic") {
    return "Logarithmic response. Small movements stay gentler for finer low-end control.";
  }
  if (current === "SCurve") {
    return "S-Curve response. Soft at the edges with a more assertive response through the center.";
  }
  if (current === "Custom") {
    return "Custom response. Drag dots, double-click line to add, right-click dot to delete, Alt-drag line to curve.";
  }
  return "Linear response. Output value changes at the same rate as the fader movement.";
}

export function curveDisplayName(curve) {
  const name = normalizeFaderCurve(curve);
  return name === "SCurve" ? "S-Curve" : name;
}

export function applyCurveToNormalized(binding, normalized) {
  const clamped = Math.min(1, Math.max(0, Number(normalized) || 0));
  return normalizeFaderCurve(binding?.fader_curve) === "Custom"
    ? applyCustomFaderCurve(normalizeCustomCurve(binding?.custom_curve), clamped)
    : applyFaderCurve(binding?.fader_curve, clamped);
}

export function ensureBindingShape(binding) {
  if (!binding || typeof binding !== "object") return;
  binding.feedback_enabled = binding.feedback_enabled !== false;
  binding.macro_name = normalizeMacroName(binding.macro_name);
  binding.mode = binding.mode === "Relative" ? "Relative" : "Absolute";
  binding.relative_format = normalizeRelativeFormat(binding.relative_format);
  binding.fader_curve = normalizeFaderCurve(binding.fader_curve);
  binding.custom_curve = customCurvePoints(binding);
  binding.mute_behavior = normalizeMuteBehavior(binding.mute_behavior);
  normalizeButtonLightFields(binding);
  delete binding.toggle_mute_light_mode;
  if (binding.mute_control && typeof binding.mute_control === "object") {
    binding.mute_control.mute_behavior = normalizeMuteBehavior(binding.mute_control.mute_behavior);
  }
  binding.indicator_control = normalizeBindingIndicator(binding.indicator_control, !effectiveIsButton(binding), { coerceType: true });
  let targets = getBindingTargets(binding);
  const action = binding.action;
  const special = isMacroTarget(action) || isSoundboardTarget(action);
  if (special && !targets.includes(action)) {
    targets.push(action);
    setBindingTargets(binding, targets);
  }
  const specialTargets = targets.filter((target) => isMacroTarget(target) || isSoundboardTarget(target));
  if (specialTargets.length > 1) {
    const preferred = special ? action : specialTargets[0];
    const excluded = preferred === "Macro" ? "Soundboard" : "Macro";
    targets = targets.filter((target) => target !== excluded);
    setBindingTargets(binding, targets);
    if (preferred !== "Macro") {
      binding.macro_name = "";
      binding.macro_steps = [];
    }
    if (preferred !== "Soundboard") binding.soundboard = null;
  }
  binding.soundboard = normalizeSoundboardMapping(binding.soundboard);
  binding.macro_steps =
    targets.includes("Macro")
      ? normalizeMacroDraftSteps(binding.macro_steps)
      : normalizeMacroSteps(binding.macro_steps);
}

export function isHotkeyTarget(target) {
  return target === "Hotkey";
}

export function isOpenApplicationTarget(target) {
  return target === "OpenApplication";
}

export function isAutoHotkeyScriptTarget(target) {
  return target === "AutoHotkeyScript";
}

export function ensureAuxShape(binding) {
  if (!binding) return;
  if (!("mute_control" in binding)) binding.mute_control = null;
  if (!("assign_control" in binding)) binding.assign_control = null;
  if (!("indicator_control" in binding)) binding.indicator_control = null;
  if (binding.mute_control && typeof binding.mute_control === "object") {
    binding.mute_control.mute_behavior = normalizeMuteBehavior(binding.mute_control.mute_behavior);
  }
  if (binding.assign_mode !== "Replace" && binding.assign_mode !== "Clear") {
    binding.assign_mode = "Add";
  }
}
