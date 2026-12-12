import {
  MACRO_MAX_TOP_LEVEL_STEPS,
  normalizeHotkeyMapping,
  normalizeOpenApplicationMapping,
  normalizeAutoHotkeyScriptMapping,
  normalizeMacroActionState,
} from "../../../core/binding_model.js";
import {
  defaultMacroActionStep,
  normalizeMacroName,
  defaultMacroWaitStep,
  defaultMacroParallelStep,
  normalizeMacroDraftSteps,
  clearMacroActionStep,
} from "../macro_draft.js";
import {
  isMacroTarget,
  isHotkeyTarget,
  isOpenApplicationTarget,
  isAutoHotkeyScriptTarget,
} from "../shape_helpers.js";

/** macro config workflow. */
export function createMacroConfig({
  lifetime,
  elements,
  getConfigBinding,
  macroState,
  normalizeMacroSelectedPath,
  renderConfigModal,
  renderConfigPreview,
  renderMacroEditor,
}) {
  function bindMacroControls() {
    lifetime.listen(elements.bindingConfigMacroName, "input", (event) => {
      const binding = getConfigBinding();
      if (binding?.action !== "Macro") return;
      binding.macro_name = normalizeMacroName(event.target.value);
      renderConfigPreview();
    });
    lifetime.listen(elements.bindingConfigBack, "click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      macroState.pageOpen = false;
      macroState.selectedPath = null;
      renderConfigModal();
    });
    for (const [button, createStep] of [
      [elements.bindingConfigMacroAddAction, defaultMacroActionStep],
      [elements.bindingConfigMacroAddWait, defaultMacroWaitStep],
      [elements.bindingConfigMacroAddParallel, defaultMacroParallelStep],
    ]) {
      lifetime.listen(button, "click", () => {
        updateMacroDraft((steps) => {
          if (steps.length >= MACRO_MAX_TOP_LEVEL_STEPS) return;
          steps.push(createStep());
          macroState.selectedPath = { type: "top", index: steps.length - 1 };
        }, { scrollSelected: true });
      });
    }
  }

  function updateMacroDraft(mutator, options = {}) {
    const binding = getConfigBinding();
    if (!binding || binding.action !== "Macro") return;
    const steps = Array.isArray(binding.macro_steps) ? binding.macro_steps : [];
    mutator(steps);
    binding.macro_steps = normalizeMacroDraftSteps(steps);
    normalizeMacroSelectedPath(binding, options.selectPath || macroState.selectedPath);
    if (options.scrollSelected) macroState.pendingSelectedScroll = true;
    renderMacroEditor(binding);
    renderConfigPreview();
  }

  function commitMacroDraftEdit(binding, { rerender = true } = {}) {
    if (!binding || binding.action !== "Macro") return;
    binding.macro_steps = normalizeMacroDraftSteps(binding.macro_steps);
    normalizeMacroSelectedPath(binding);
    if (rerender) renderMacroEditor(binding);
    renderConfigPreview();
  }

  function sameMacroTargets(a = [], b = []) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((target, index) => JSON.stringify(target) === JSON.stringify(b[index]));
  }

  function setMacroActionTargetFromTargetSelect(step, targetSelect, previous = {}) {
    const selectedTargets = Array.isArray(targetSelect.__selectedTargets)
      ? targetSelect.__selectedTargets
      : targetSelect.__selectedTarget
        ? [targetSelect.__selectedTarget]
        : [];
    if (selectedTargets.some(isMacroTarget) || targetSelect.dataset.action === "Macro") {
      Object.assign(step, previous);
      return false;
    }
    const usableTargets = selectedTargets.filter(
      (target) => target && target !== "Unset" && !isMacroTarget(target),
    );
    if (usableTargets.length === 0) {
      clearMacroActionStep(step);
      return true;
    }

    const targetChanged = !sameMacroTargets(previous.targets || [], usableTargets);
    const hasHotkeyTarget = usableTargets.some(isHotkeyTarget);
    const hasOpenApplicationTarget = usableTargets.some(isOpenApplicationTarget);
    const hasAutoHotkeyScriptTarget = usableTargets.some(isAutoHotkeyScriptTarget);
    step.targets = usableTargets;
    if (targetChanged && !hasHotkeyTarget && !hasOpenApplicationTarget && !hasAutoHotkeyScriptTarget) {
      step.action = "";
      delete step.action_role;
      delete step.action_label;
      delete step.value_kind;
      delete step.value;
      step.state = "Default";
      step.hotkey = null;
      step.open_application = null;
      step.autohotkey_script = null;
      return true;
    }

    if (hasHotkeyTarget) {
      step.action = "Hotkey";
      step.hotkey = normalizeHotkeyMapping(step.hotkey);
    } else if (hasOpenApplicationTarget) {
      step.action = "OpenApplication";
      step.open_application = normalizeOpenApplicationMapping(
        targetSelect?.getOpenApplication?.() || targetSelect?.__openApplication,
      );
    } else if (hasAutoHotkeyScriptTarget) {
      step.action = "RunAutoHotkeyScript";
      step.autohotkey_script = normalizeAutoHotkeyScriptMapping(
        targetSelect?.getAutoHotkeyScript?.() || targetSelect?.__autoHotkeyScript,
      );
    }
    return true;
  }

  function applyMacroActionOptionToStep(step, actionOption, targetSelect = null) {
    if (!step || !actionOption) return;
    const action = String(actionOption.value || "");
    step.action = action;
    const role = String(actionOption.role || actionOption.action_role || "")
      .trim()
      .toLowerCase();
    const label = String(actionOption.label || "").trim();
    const valueKind = String(actionOption.value_kind || actionOption.valueKind || "").trim();
    if (role) step.action_role = role;
    else delete step.action_role;
    if (label && role !== "value") step.action_label = label;
    else delete step.action_label;
    if (valueKind) step.value_kind = valueKind;
    else delete step.value_kind;
    if (action === "Volume" && role === "value") {
      step.value = Math.min(1, Math.max(0, Number(step.value ?? 1)));
    } else {
      delete step.value;
    }
    step.state = normalizeMacroActionState(
      step.state || (action === "ToggleMute" || action === "ToggleEffect" ? "Toggle" : "Default"),
    );
    step.hotkey = action === "Hotkey" ? normalizeHotkeyMapping(step.hotkey) : null;
    step.open_application =
      action === "OpenApplication"
        ? normalizeOpenApplicationMapping(
            targetSelect?.getOpenApplication?.() || targetSelect?.__openApplication || step.open_application,
          )
        : null;
    step.autohotkey_script =
      action === "RunAutoHotkeyScript"
        ? normalizeAutoHotkeyScriptMapping(
            targetSelect?.getAutoHotkeyScript?.() ||
              targetSelect?.__autoHotkeyScript ||
              step.autohotkey_script,
          )
        : null;
  }

  function buildMacroStateSelect(step, onChange) {
    const select = document.createElement("select");
    select.className = "binding-config-macro-select";
    const options = step.action === "ToggleMute" ? ["Toggle", "Mute", "Unmute"] : ["Toggle", "On", "Off"];
    for (const value of options) {
      const option = document.createElement("option");
      option.textContent = value;
      select.appendChild(option);
    }
    select.value = options.includes(step.state) ? step.state : "Toggle";
    select.addEventListener("change", () => {
      step.state = select.value;
      onChange({ rerender: false });
    });
    return select;
  }

  return {
    bindMacroControls,
    updateMacroDraft,
    commitMacroDraftEdit,
    setMacroActionTargetFromTargetSelect,
    applyMacroActionOptionToStep,
    buildMacroStateSelect,
  };
}
