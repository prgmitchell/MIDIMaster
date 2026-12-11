import { renderLearnPanel } from "../../features/ui/learn_panel.js";
import {
  modifierForField,
  setControlMapping,
} from "../../core/fader_modifiers.js";
import { findControlConflict } from "../../core/control_mapping.js";
import { t } from "../i18n.js";
import { normalizeCustomCurvePoints } from "../../core/binding_model.js";

/** binding creation workflow. */
export function createBindingCreation({
  features,
  selection,
  showAlert,
  bindingEdits,
  elements,
  profileState,
}) {
  const { learnPanel, learnPanelCancel, learnPanelClose, learnPanelConfirm } = elements;
  function hideCreateLearnPanel() {
    if (!learnPanel) return;
    learnPanel.classList.add("hidden");
    renderLearnPanel(elements, t, { message: t("bindings.learnMessage") });
    if (learnPanelConfirm) learnPanelConfirm.textContent = t("common.transfer");
  }

  function normalizeLearnedControlMapping(learned) {
    return {
      device_id: String(learned?.device_id || ""),
      channel: Number(learned?.channel),
      controller: Number(learned?.controller),
      msg_type: String(learned?.msg_type || "ControlChange"),
    };
  }

  async function promptCreateLearnTransfer(message) {
    if (!learnPanel) return false;
    renderLearnPanel(elements, t, { message: message || "", transfer: true });
    if (learnPanelConfirm) learnPanelConfirm.textContent = "Transfer";
    learnPanel.classList.remove("hidden");

    return new Promise((resolve) => {
      const listeners = new AbortController();
      const { signal } = listeners;
      const finish = (confirmed) => {
        listeners.abort();
        resolve(confirmed);
      };
      learnPanelCancel?.addEventListener("click", () => finish(false), { signal });
      learnPanelClose?.addEventListener("click", () => finish(false), { signal });
      learnPanelConfirm?.addEventListener("click", () => finish(true), { signal });
      learnPanel.addEventListener("click", (event) => {
        if (event.target === learnPanel) finish(false);
      }, { signal });
    });
  }

  function createBindingFromLearn(payload) {
    const msgType = payload.msg_type || "ControlChange";
    const controlKind = payload.control_kind || "Auto";
    const isButton =
      controlKind === "Button" ||
      (controlKind === "Auto" &&
        (msgType === "Note" || msgType === "ProgramChange"));
    const control = {
      channel: payload.channel,
      controller: payload.controller,
      msg_type: msgType,
    };
    const defaultName = t("bindings.bindingFallback", {
      number: profileState.bindings.length + 1,
    });
    return {
      id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: defaultName,
      device_id: payload.device_id,
      control,
      control_kind: controlKind,
      targets: ["Unset"],
      target: "Unset",
      action: isButton ? "ToggleMute" : "Volume",
      mode: "Absolute",
      relative_format: "Auto",
      fader_curve: "Linear",
      custom_curve: normalizeCustomCurvePoints([]),
      deadzone: 0,
      debounce_ms: 0,
      mute_behavior: "ToggleOnPress",
      indicator_control: null,
      mute_control: null,
      assign_control: null,
      assign_mode: "Add",
      hotkey: null,
      open_application: null,
    };
  }

  async function addBindingFromLearn(learned) {
    try {
      const learnedMapping = normalizeLearnedControlMapping(learned);
      const previous = profileState.bindings;
      const next = [...previous];
      const conflict = findControlConflict(previous, learnedMapping);

      if (conflict && conflict.field === "control") {
        hideCreateLearnPanel();
        const owner = conflict.binding?.name || t("bindings.unnamedBinding");
        showAlert(
          t("bindings.alreadyAssignedTitle"),
          t("bindings.alreadyAssignedMessage", { name: owner }),
        );
        return;
      }

      if (
        conflict &&
        (conflict.field.startsWith("modifier:") ||
          conflict.field === "mute_control" ||
          conflict.field === "assign_control" ||
          conflict.field === "indicator_control")
      ) {
        const owner = conflict.binding?.name || t("bindings.unnamedBinding");
        const ownerSlot =
          conflict.field === "mute_control"
            ? t("bindings.mute")
            : conflict.field === "assign_control"
              ? t("common.assign")
              : modifierForField(conflict.binding, conflict.field)?.kind ||
                "Indicator";
        const confirmed = await promptCreateLearnTransfer(
          t("bindings.transferFromAuxMessage", {
            slot: ownerSlot,
            name: owner,
          }),
        );
        if (!confirmed) {
          hideCreateLearnPanel();
          return;
        }

        const ownerDraft = structuredClone(conflict.binding);
        setControlMapping(ownerDraft, conflict.field, null);
        next[previous.findIndex((row) => row.id === ownerDraft.id)] = ownerDraft;
      }

      const binding = createBindingFromLearn(learned);
      next.push(binding);
      await bindingEdits.applyList(previous, next);
      selection.editingId = null;
      selection.pendingFocusId = null;
      features.bindings?.renderBindings();
      await features.bindings?.openBindingTargetPicker?.(binding.id);
      hideCreateLearnPanel();
    } catch (error) {
      hideCreateLearnPanel();
      showAlert(t("bindings.createFailedTitle"), String(error));
    }
  }

  return { addBindingFromLearn };
}
