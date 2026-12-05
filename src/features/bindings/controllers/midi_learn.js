import { effectiveIsButton } from "../shape_helpers.js";

/** midi learn workflow. */
export function createMidiLearn({
  elements,
  editorState,
  hideLearnPanel,
  labelForMidiDevice,
  listState,
  renderConfigPreview,
  syncFeedbackControllerInputState,
  updateModifierLearnUi = () => {},
  updateOutputLearnUi = () => {},
  discardUnmappedModifiers = () => {},
  t,
}) {
  const midiSummaryKeys = new WeakMap();

  function updateAuxLearnUi() {
    updateModifierLearnUi();
    updateOutputLearnUi();
    const indicatorLearn = elements.bindingConfigIndicatorLearn;
    const feedbackLearn = elements.bindingConfigFeedbackLearn;
    const indicatorClear = elements.bindingConfigIndicatorClear;
    const feedbackClear = elements.bindingConfigFeedbackClear;
    const previewLearnButton = elements.bindingConfigPreviewLearnButton;
    const buttonLearnButton = elements.bindingConfigButtonLearnButton;
    const transferLocked = Boolean(editorState.transferPrompt);
    const learningPrimary = editorState.learnField === "control";
    const binding = getConfigBinding();
    const isButton = effectiveIsButton(binding);
    const feedbackDisabled = binding?.feedback_enabled === false;
    const buttonFeedbackDisabled = isButton && feedbackDisabled;

    const active = editorState.learnField === "indicator_control";
    for (const [button, labelKey, disabled] of [
      [indicatorLearn, "bindings.learnIndicatorOutput", buttonFeedbackDisabled],
      [feedbackLearn, "bindings.learnFeedbackOutput", false],
    ]) {
      if (!button) continue;
      const label = t(active ? "bindings.listening" : labelKey);
      button.classList.toggle("is-learning", active);
      button.title = label;
      button.setAttribute("aria-label", label);
      button.disabled = disabled || transferLocked || Boolean(editorState.learnField && !active);
    }

    const locked = transferLocked || Boolean(editorState.learnField);
    const indicatorLocked = locked || buttonFeedbackDisabled;
    const ledLocked = locked || binding?.led_enabled !== true || !binding?.led_control;
    for (const [control, disabled] of [
      [indicatorClear, indicatorLocked],
      [elements.bindingConfigIndicatorMsgType, indicatorLocked],
      [elements.bindingConfigIndicatorChannel, indicatorLocked],
      [elements.bindingConfigIndicatorController, indicatorLocked],
      [feedbackClear, locked],
      [elements.bindingConfigFeedbackMsgType, locked],
      [elements.bindingConfigFeedbackChannel, locked || feedbackDisabled],
      [elements.bindingConfigFeedbackMode, locked],
      [elements.bindingConfigLedChannel, ledLocked || binding?.led_control?.msg_type === "ChannelPressure"],
      [elements.bindingConfigLedController, ledLocked],
      [elements.bindingConfigLedMsgType, locked],
      [listState.ledMsgTypeDropdown?.button, locked],
      [listState.feedbackModeDropdown?.button, locked],
    ]) {
      if (control) control.disabled = disabled;
    }
    syncFeedbackControllerInputState(locked, feedbackDisabled);
    for (const [entry, disabled] of [
      [listState.indicatorMsgTypeDropdown, indicatorLocked],
      [listState.feedbackOutputMsgTypeDropdown, locked],
    ]) {
      if (!entry) continue;
      entry.button.disabled = disabled;
      entry.button.setAttribute("aria-disabled", String(disabled));
      entry.root.classList.toggle("is-disabled", disabled);
    }
    for (const learnButton of [previewLearnButton, buttonLearnButton]) {
      if (!learnButton) continue;
      const label = isButton
        ? t("bindings.learnButton")
        : t("bindings.learnFader");
      learnButton.classList.remove("is-learning");
      learnButton.textContent = label;
      learnButton.title = label;
      learnButton.setAttribute("aria-label", label);
      learnButton.disabled =
        transferLocked || Boolean(editorState.learnField && !learningPrimary);
    }
  }

  function stopAuxLearn(options = {}) {
    const closePanel = options.closePanel !== false;
    editorState.learnSession?.cancel();
    editorState.learnSession = null;
    editorState.learnField = null;
    if (closePanel) discardUnmappedModifiers();
    updateAuxLearnUi();
    renderConfigPreview();
    if (closePanel) {
      hideLearnPanel();
    }
  }

  function renderMidiMappingSummary(element, deviceId, control, controlText) {
    if (!element) return;
    const deviceLabel = control
      ? labelForMidiDevice(deviceId) || String(deviceId || "").trim()
      : "";
    const unmappedLabel = t("bindings.notMapped");
    const key = [Boolean(control), deviceLabel, controlText, unmappedLabel];
    if (
      midiSummaryKeys
        .get(element)
        ?.every((value, index) => value === key[index])
    )
      return;
    midiSummaryKeys.set(element, key);
    element.innerHTML = "";
    if (!control) {
      element.textContent = unmappedLabel;
      return;
    }

    const wrapper = document.createElement("span");
    wrapper.className = "binding-config-midi-stack";
    wrapper.title = deviceLabel
      ? `${deviceLabel} - ${controlText}`
      : controlText;

    const device = document.createElement("span");
    device.className = "binding-config-midi-device";
    device.textContent = deviceLabel || unmappedLabel;

    const controlLabelEl = document.createElement("span");
    controlLabelEl.className = "binding-config-midi-control";
    controlLabelEl.textContent = controlText;

    wrapper.appendChild(device);
    wrapper.appendChild(controlLabelEl);
    element.appendChild(wrapper);
  }

  function formatPreviewMidiValue(
    binding,
    normalizedValue,
    rawNormalizedValue = null,
  ) {
    const value = Math.min(1, Math.max(0, Number(rawNormalizedValue ?? normalizedValue) || 0));
    const maximum = String(binding?.control?.msg_type) === "PitchBend" ? 16383 : 127;
    return `${Math.round(value * maximum)} / ${maximum}`;
  }

  function normalizeAuxControl(learned) {
    if (!learned || typeof learned !== "object") return null;
    return {
      device_id: learned.device_id,
      channel: learned.channel,
      controller: learned.controller,
      msg_type: learned.msg_type || "ControlChange",
      control_kind: learned.control_kind || "Auto",
      mode: "Absolute",
      deadzone: 0,
      debounce_ms: 0,
      mute_behavior: "ToggleOnPress",
    };
  }

  function getConfigBinding() {
    return editorState.draft;
  }

  return {
    updateAuxLearnUi,
    stopAuxLearn,
    renderMidiMappingSummary,
    formatPreviewMidiValue,
    normalizeAuxControl,
    getConfigBinding,
  };
}
