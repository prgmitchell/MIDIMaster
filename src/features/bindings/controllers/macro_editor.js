import { prepareMacroDraftBinding, ensureMacroName } from "../macro_draft.js";
import { MACRO_MAX_TOP_LEVEL_STEPS } from "../../../core/binding_model.js";

/** macro editor workflow. */
export function createMacroEditor({
  elements,
  macroPathForFirstStep,
  macroState,
  normalizeMacroSelectedPath,
  renderMacroProperties,
  renderMacroStepCard,
  scrollSelectedMacroStepIntoView,
  t,
}) {
  function renderMacroEditor(binding) {
    const section = elements.bindingConfigMacroSection;
    if (!section) return;
    prepareMacroDraftBinding(binding, { preservePlaceholders: true });
    normalizeMacroSelectedPath(binding, macroState.selectedPath || macroPathForFirstStep(binding));
    elements.bindingConfigMacroName.value = ensureMacroName(binding, { defaultIfBlank: true });
    elements.bindingConfigMacroCount.textContent = String(binding.macro_steps.length);
    for (const button of section.querySelectorAll(".binding-config-macro-add-actions button")) {
      button.disabled = binding.macro_steps.length >= MACRO_MAX_TOP_LEVEL_STEPS;
    }
    const list = elements.bindingConfigMacroList;
    list.replaceChildren();
    binding.macro_steps.forEach((step, index) => {
      const path = { type: "top", index };
      renderMacroStepCard(list, binding, step, path);
      if (step.kind === "parallel" && Array.isArray(step.steps) && step.steps.length > 0) {
        const children = document.createElement("div");
        children.className = "binding-config-macro-parallel-children";
        step.steps.forEach((child, childIndex) => {
          renderMacroStepCard(
            children,
            binding,
            child,
            { type: "parallel", groupIndex: index, index: childIndex },
            { child: true },
          );
        });
        list.appendChild(children);
      }
    });
    if (binding.macro_steps.length === 0) {
      const empty = document.createElement("div");
      empty.className = "binding-config-macro-empty-state";
      empty.textContent = t("macro.noStepsYet");
      list.appendChild(empty);
    }
    renderMacroProperties(elements.bindingConfigMacroProperties, binding);
    scrollSelectedMacroStepIntoView();
  }

  return { renderMacroEditor };
}
