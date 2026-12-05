import {
  createSelectDropdownShell,
  renderNativeSelectDropdown,
} from "../../ui/dropdown_select.js";
import {
  ensureFaderModifiers,
  modifierField,
} from "../../../core/fader_modifiers.js";
import { muteIconSvg, bindingActionIconSvg } from "../icons.js";
import { assignModeTooltip, muteBehaviorTooltip } from "../shape_helpers.js";
import { bindFaderAddMenu, createFaderListDrag } from "./fader_list_drag.js";

const messageLabels = new Map([
  ["Note", "Note"], ["PitchBend", "PB"], ["ProgramChange", "Program"],
]);

export function createFaderModifiers({
  elements,
  editorState,
  getConfigBinding,
  lifetime,
  startAuxLearn,
  t,
  renderMidiMappingSummary,
}) {
  const dropdowns = new Map();
  const drag = createFaderListDrag({
    container: elements.bindingConfigModifiersList,
    rowSelector: "[data-modifier-id]",
    gripSelector: ".binding-config-modifier-grip",
    getId: (row) => row.dataset.modifierId,
    move: moveModifier,
    getOrder: () => getConfigBinding()?.modifiers.map((modifier) => modifier.id) || [],
    locked: () => locked(),
    lifetime,
  });

  function disposeModifiers() {
    drag.cancel();
    dropdowns.clear();
  }

  function renderModeDropdown(entry, mode) {
    renderNativeSelectDropdown({
      entry,
      selectEl: mode,
      truncateDisplayLabel: false,
    });
    entry.button.title = mode.title;
    entry.button.setAttribute("aria-label", mode.getAttribute("aria-label"));
  }

  const locked = () =>
    Boolean(editorState.learnField || editorState.transferPrompt);
  const label = (kind) =>
    t(
      kind === "Mute"
        ? "bindings.mute"
        : kind === "Solo"
          ? "bindings.solo"
          : "common.assign",
    );
  const modeTooltip = (kind, value) =>
    kind === "Assign"
      ? assignModeTooltip(value)
      : kind === "Solo"
        ? t(
            value === "SetFromValue"
              ? "bindings.soloMatchTooltip"
              : "bindings.soloToggleTooltip",
          )
        : muteBehaviorTooltip(value);

  function moveModifier(id, to) {
    const binding = getConfigBinding();
    if (!binding || locked()) return;
    const from = binding.modifiers.findIndex((modifier) => modifier.id === id);
    if (from < 0 || to < 0 || to >= binding.modifiers.length || from === to) return;
    binding.modifiers.splice(to, 0, binding.modifiers.splice(from, 1)[0]);
    renderModifiers(binding);
    Array.from(elements.bindingConfigModifiersList.children)
      .find((row) => row.dataset.modifierId === id)
      ?.querySelector(".binding-config-modifier-grip")?.focus();
  }

  function remove(id) {
    const binding = getConfigBinding();
    if (!binding || locked()) return;
    binding.modifiers = ensureFaderModifiers(binding).filter(
      (modifier) => modifier.id !== id,
    );
    editorState.acceptedTransfers.delete(modifierField(id));
    renderModifiers(binding);
  }

  function discardUnmappedModifiers() {
    const binding = getConfigBinding();
    if (!binding || !Array.isArray(binding.modifiers)) return;
    binding.modifiers = binding.modifiers.filter((modifier) => {
      if (modifier.control?.device_id?.trim()) return true;
      editorState.acceptedTransfers.delete(modifierField(modifier.id));
      return false;
    });
    renderModifiers(binding);
  }

  function renderModifiers(binding) {
    const list = elements.bindingConfigModifiersList;
    if (!list) return;
    const scrollTop = list.scrollTop;
    disposeModifiers();
    list.replaceChildren();
    const modifiers = ensureFaderModifiers(binding).filter(
      (modifier) => modifier.control?.device_id?.trim(),
    );
    for (const modifier of modifiers) {
      const row = document.getElementById("binding-config-modifier-row-template").content.firstElementChild.cloneNode(true);
      row.dataset.modifierId = modifier.id;
      const grip = row.querySelector(".binding-config-modifier-grip");
      grip.title = t("bindings.reorderModifier");
      grip.setAttribute("aria-label", grip.title);
      const icon = row.querySelector(".binding-config-modifier-icon");
      icon.classList.add("binding-config-modifier-icon--" + modifier.kind.toLowerCase());
      icon.innerHTML =
        modifier.kind === "Mute"
          ? muteIconSvg(false)
          : bindingActionIconSvg(modifier.kind === "Solo" ? "solo" : "assign");
      row.querySelector("strong").textContent = label(modifier.kind);
      const control = modifier.control;
      const type = messageLabels.get(control.msg_type) || "CC";
      renderMidiMappingSummary(
        row.querySelector(".binding-config-modifier-mapping"), control.device_id, control,
        `Ch ${control.channel} ${type} ${control.controller}`,
      );
      const mode = row.querySelector("select");
      mode.dataset.modifierMode = modifier.id;
      mode.setAttribute(
        "aria-label",
        `${label(modifier.kind)} ${t("bindings.modifierMode")}`,
      );
      const modes =
        modifier.kind === "Assign"
          ? [
              ["Add", "common.add"],
              ["Replace", "bindings.replace"],
              ["Clear", "common.clear"],
            ]
          : [
              ["ToggleOnPress", "bindings.toggle"],
              ["SetFromValue", "common.match"],
            ];
      for (const [value, key] of modes) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = t(key);
        mode.appendChild(option);
      }
      mode.value =
        modifier.kind === "Assign"
          ? modifier.assign_mode || "Add"
          : modifier.control?.mute_behavior ||
            modifier.mute_behavior ||
            "ToggleOnPress";
      mode.title = modeTooltip(modifier.kind, mode.value);
      const learn = row.querySelector("[data-modifier-learn]");
      learn.dataset.modifierLearn = modifierField(modifier.id);
      learn.innerHTML = elements.bindingConfigFeedbackLearn?.innerHTML || "";
      const clear = row.querySelector("[data-modifier-remove]");
      clear.dataset.modifierRemove = modifier.id;
      clear.title = t("bindings.removeModifier");
      clear.setAttribute(
        "aria-label",
        `${t("bindings.removeModifier")}: ${label(modifier.kind)}`,
      );
      clear.innerHTML = bindingActionIconSvg("remove");
      list.appendChild(row);
      const entry = createSelectDropdownShell({
        selectEl: mode,
        rootClass: "binding-config-modifier-dropdown settings-select-dropdown",
        title: mode.title,
      });
      dropdowns.set(modifier.id, entry);
      renderModeDropdown(entry, mode);
    }
    if (!modifiers.length) {
      const empty = document.createElement("p");
      empty.className = "binding-config-modifiers-empty";
      empty.textContent = t("bindings.noModifiers");
      list.appendChild(empty);
    }
    list.scrollTop = scrollTop;
    updateModifierLearnUi();
  }

  function updateModifierLearnUi() {
    const list = elements.bindingConfigModifiersList;
    if (!list) return;
    for (const button of list.querySelectorAll("[data-modifier-learn]")) {
      const active = editorState.learnField === button.dataset.modifierLearn;
      const text = t(active ? "bindings.listening" : "common.learn");
      button.title = text;
      button.setAttribute("aria-label", text);
      button.classList.toggle("is-learning", active);
      button.disabled = Boolean(
        editorState.transferPrompt || (editorState.learnField && !active),
      );
    }
    for (const control of list.querySelectorAll(
      "select, [data-modifier-remove], .binding-config-modifier-grip",
    ))
      control.disabled = locked();
    for (const entry of dropdowns.values()) entry.button.disabled = locked();
    if (elements.bindingConfigModifierAdd)
      elements.bindingConfigModifierAdd.disabled = locked();
  }

  function bindModifiersUi() {
    const closeMenu = bindFaderAddMenu(lifetime, elements.bindingConfigModifierAdd, elements.bindingConfigModifierMenu);
    lifetime.listen(elements.bindingConfigModifierMenu, "click", async (event) => {
      const kind = event.target.closest("[data-modifier-kind]")?.dataset
        .modifierKind;
      const binding = getConfigBinding();
      if (!kind || !binding || locked()) return;
      const modifier = {
        id: crypto.randomUUID(),
        kind,
        control: null,
        assign_mode: "Add",
        mute_behavior: "ToggleOnPress",
      };
      ensureFaderModifiers(binding).push(modifier);
      closeMenu();
      renderModifiers(binding);
      await startAuxLearn(modifierField(modifier.id));
    });
    lifetime.listen(elements.bindingConfigModifiersList, "click", (event) => {
      const row = event.target.closest("[data-modifier-id]");
      if (!row || locked()) return;
      const learn = event.target.closest("[data-modifier-learn]");
      const clear = event.target.closest("[data-modifier-remove]");
      if (learn)
        startAuxLearn(learn.dataset.modifierLearn);
      else if (clear) remove(clear.dataset.modifierRemove);
      updateModifierLearnUi();
    });
    lifetime.listen(elements.bindingConfigModifiersList, "change", (event) => {
      const id = event.target.dataset.modifierMode;
      const binding = getConfigBinding();
      if (!id || !binding || locked()) return;
      const modifier = binding.modifiers.find((item) => item.id === id);
      if (modifier.kind === "Assign") modifier.assign_mode = event.target.value;
      else {
        modifier.mute_behavior = event.target.value;
        if (modifier.control)
          modifier.control.mute_behavior = event.target.value;
      }
      event.target.title = modeTooltip(modifier.kind, event.target.value);
      renderModeDropdown(dropdowns.get(id), event.target);
    });
    drag.bind();
  }

  return {
    renderModifiers,
    bindModifiersUi,
    updateModifierLearnUi,
    disposeModifiers,
    discardUnmappedModifiers,
  };
}
