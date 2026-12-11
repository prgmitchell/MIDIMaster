import { createLedFeedbackEditor } from "./led_feedback_editor.js";
import { effectiveButtonLightMode, normalizeButtonLightBehavior } from "../../../core/binding_model.js";
import { renderNativeSelectDropdown } from "../../ui/dropdown_select.js";
import { normalizeControlKind } from "../shape_helpers.js";

/** feedback editor workflow. */
export function createFeedbackEditor({
  elements,
  lifetime,
  invoke,
  editorState,
  getConfigBinding,
  listState,
  renderConfigPreview,
  t,
  updateAuxLearnUi,
}) {
  const led = createLedFeedbackEditor({ elements, lifetime, invoke, editorState, getConfigBinding, listState, t });

  function buttonLightOptionText(value) {
    if (value === "Disabled") {
      return t("bindings.feedbackDisabled");
    }
    const mode = value === "MappedWhenAssigned" ? "MappedWhenAssigned" : normalizeButtonLightBehavior(value);
    switch (mode) {
      case "MappedWhenAssigned":
        return t("bindings.buttonLightWhenMapped");
      case "InvertState":
        return t("bindings.buttonLightWhenOff");
      case "Pressed":
        return t("bindings.buttonLightWhilePressed");
      case "FollowState":
      case "Activity":
      default:
        return t("bindings.buttonLightWhenOn");
    }
  }

  function buttonLightSelectValue(binding) {
    if (binding?.feedback_enabled === false) return "Disabled";
    return effectiveButtonLightMode(binding);
  }

  function renderButtonLightDropdown() {
    if (!listState.buttonLightDropdown || !elements.bindingConfigButtonLightSelect) return;
    renderNativeSelectDropdown({
      entry: listState.buttonLightDropdown,
      selectEl: elements.bindingConfigButtonLightSelect,
      fallbackText: t("bindings.buttonLightWhenMapped"),
      formatOptionText: (option) => buttonLightOptionText(option.value),
      truncateDisplayLabel: false,
    });
  }

  const buttonFields = {
    select: elements.bindingConfigIndicatorMsgType,
    channel: elements.bindingConfigIndicatorChannel,
    controller: elements.bindingConfigIndicatorController,
    container: elements.bindingConfigIndicatorCustom,
    dropdown: "indicatorMsgTypeDropdown",
  };
  const faderFields = {
    select: elements.bindingConfigFeedbackMsgType,
    channel: elements.bindingConfigFeedbackChannel,
    controller: elements.bindingConfigFeedbackController,
    container: elements.bindingConfigFeedbackOutputCustom,
    dropdown: "feedbackOutputMsgTypeDropdown",
  };

  function renderIndicatorDropdowns() {
    for (const fields of [buttonFields, faderFields]) {
      const entry = listState[fields.dropdown];
      if (!entry || !fields.select) continue;
      renderNativeSelectDropdown({
        entry,
        selectEl: fields.select,
        fallbackText: "Note",
        formatOptionText: (option) => option.textContent || option.value,
        onOptionSelected: () => updateMapping(fields),
        truncateDisplayLabel: false,
      });
    }
  }

  function clampMidiNumber(value, min, max, fallback) {
    const number = Math.trunc(Number(value));
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
  }

  function normalizeIndicatorControl(raw, options = {}) {
    if (!raw || typeof raw !== "object") return null;
    const deviceId = String(raw.device_id || "").trim();
    if (!deviceId) return null;
    const allowPitchBend = options.allowPitchBend === true;
    const msgType =
      raw.msg_type === "Note"
        ? "Note"
        : allowPitchBend && raw.msg_type === "PitchBend"
          ? "PitchBend"
          : "ControlChange";
    return {
      device_id: deviceId,
      channel: clampMidiNumber(raw.channel, 0, 15, 0),
      controller: msgType === "PitchBend" ? 0 : clampMidiNumber(raw.controller, 0, 127, 0),
      msg_type: msgType,
      control_kind: options.controlKind || normalizeControlKind(raw.control_kind),
      mode: "Absolute",
      deadzone: 0,
      debounce_ms: 0,
      mute_behavior: "ToggleOnPress",
    };
  }

  function defaultIndicatorControl(binding, controlKind = "Button") {
    const allowPitchBend = controlKind === "Continuous";
    const primaryMsgType =
      binding?.control?.msg_type === "ControlChange"
        ? "ControlChange"
        : allowPitchBend && binding?.control?.msg_type === "PitchBend"
          ? "PitchBend"
          : "Note";
    return normalizeIndicatorControl(
      {
        device_id: binding?.device_id,
        channel: binding?.control?.channel ?? 0,
        controller: binding?.control?.controller ?? 0,
        msg_type: primaryMsgType,
        control_kind: controlKind,
      },
      {
        allowPitchBend,
        controlKind,
      },
    );
  }

  function ensureIndicatorControl(binding, controlKind = "Button") {
    if (!binding || typeof binding !== "object") return null;
    const allowPitchBend = controlKind === "Continuous";
    const normalized = normalizeIndicatorControl(binding.indicator_control, { allowPitchBend, controlKind });
    if (normalized) {
      binding.indicator_control = normalized;
      return normalized;
    }
    const fallback = defaultIndicatorControl(binding, controlKind);
    binding.indicator_control = fallback;
    return fallback;
  }

  function syncFeedbackControllerInputState(lockClear = false, feedbackDisabled = false) {
    if (!elements.bindingConfigFeedbackController) return;
    const isPitchBend = elements.bindingConfigFeedbackMsgType?.value === "PitchBend";
    if (isPitchBend) {
      elements.bindingConfigFeedbackController.type = "text";
      elements.bindingConfigFeedbackController.value = "N/A";
      elements.bindingConfigFeedbackController.disabled = true;
      elements.bindingConfigFeedbackController.readOnly = true;
      elements.bindingConfigFeedbackController.classList.add("is-readonly");
      return;
    }
    elements.bindingConfigFeedbackController.type = "number";
    elements.bindingConfigFeedbackController.min = "0";
    elements.bindingConfigFeedbackController.max = "127";
    elements.bindingConfigFeedbackController.step = "1";
    elements.bindingConfigFeedbackController.inputMode = "numeric";
    elements.bindingConfigFeedbackController.disabled = lockClear || feedbackDisabled;
    elements.bindingConfigFeedbackController.readOnly = false;
    elements.bindingConfigFeedbackController.classList.remove("is-readonly");
  }

  function syncMapping(fields, binding, { forceCustom = false } = {}) {
    const fader = fields === faderFields;
    if (fader) led.sync(binding);
    const options = fader ? { allowPitchBend: true, controlKind: "Continuous" } : {};
    const kind = fader ? "Continuous" : "Button";
    const disabled = binding?.feedback_enabled === false;
    let mapping = normalizeIndicatorControl(binding?.indicator_control, options);
    if (binding && mapping) binding.indicator_control = mapping;
    if (!mapping && binding && forceCustom) mapping = ensureIndicatorControl(binding, kind);
    const control = mapping || defaultIndicatorControl(binding, kind);

    if (fields.container) {
      fields.container.classList.remove("hidden");
      fields.container.classList.add("is-visible");
      fields.container.setAttribute("aria-hidden", "false");
      fields.container.classList.toggle("is-feedback-disabled", disabled);
    }
    if (fields.select) fields.select.value = fader && disabled ? "Disabled" : control?.msg_type || "Note";
    if (fields.channel) fields.channel.value = String((control?.channel ?? 0) + 1);
    if (fields.controller) fields.controller.value = String(control?.controller ?? 0);
    if (fader) {
      syncFeedbackControllerInputState(Boolean(editorState.transferPrompt || editorState.learnField), disabled);
    } else {
      elements.bindingConfigButtonLightSection?.classList.add("is-indicator-custom");
    }
    renderIndicatorDropdowns();
  }

  function updateMapping(fields) {
    const binding = getConfigBinding();
    if (!binding) return;
    const fader = fields === faderFields;
    if (fader) {
      binding.feedback_enabled = fields.select?.value !== "Disabled";
      if (!binding.feedback_enabled) {
        syncMapping(fields, binding);
        updateAuxLearnUi();
        renderConfigPreview();
        return;
      }
    }
    const current = ensureIndicatorControl(binding, fader ? "Continuous" : "Button");
    if (!current) return;
    const pitchBend = fader && fields.select?.value === "PitchBend";
    binding.indicator_control = normalizeIndicatorControl({
      ...current,
      msg_type: pitchBend ? "PitchBend" : fields.select?.value === "ControlChange" ? "ControlChange" : "Note",
      channel: clampMidiNumber((Number(fields.channel?.value) || 1) - 1, 0, 15, 0),
      controller: pitchBend ? 0 : clampMidiNumber(fields.controller?.value, 0, 127, current.controller),
    }, fader ? { allowPitchBend: true, controlKind: "Continuous" } : {});
    syncMapping(fields, binding, { forceCustom: true });
    renderConfigPreview();
  }

  function syncButtonLightUi(binding) {
    const select = elements.bindingConfigButtonLightSelect;
    if (!select) return;
    select.value = buttonLightSelectValue(binding);
    select.disabled = false;
    select.title = t("bindings.toggleMuteLight");
    const row = elements.bindingConfigButtonLightSelectRow || select.closest?.(".binding-config-select-row");
    row?.classList.remove("is-disabled", "hidden");
    const dropdown = listState.buttonLightDropdown;
    if (dropdown) {
      dropdown.button.disabled = false;
      dropdown.button.title = t("bindings.toggleMuteLight");
      dropdown.button.setAttribute("aria-disabled", "false");
      dropdown.root.classList.remove("is-disabled");
      renderButtonLightDropdown();
    }
    syncMapping(buttonFields, binding);
  }

  return {
    syncButtonLightUi,
    renderButtonLightDropdown,
    renderIndicatorDropdowns,
    normalizeIndicatorControl,
    syncFeedbackControllerInputState,
    syncIndicatorUi: (binding, options) => syncMapping(buttonFields, binding, options),
    syncFeedbackOutputUi: (binding, options) => syncMapping(faderFields, binding, options),
    updateIndicatorFromFields: () => updateMapping(buttonFields),
    updateFeedbackOutputFromFields: () => updateMapping(faderFields),
  };
}
