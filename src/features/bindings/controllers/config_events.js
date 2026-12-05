import { createSelectDropdownShell } from "../../ui/dropdown_select.js";
import { normalizeButtonLightBehavior, presetCurvePoints } from "../../../core/binding_model.js";
import { curveEditorPoints } from "../shape_helpers.js";
import { localCustomCurvePoint, segmentIndexForCurveX } from "../curve_geometry.js";

/** config events workflow. */
export function createConfigEvents({
  lifetime,
  activeCustomCurvePreset,
  alertAction,
  addCustomCurvePoint,
  cancelMacroDrag,
  clearTransferPrompt,
  closeConfigModal,
  closeCurvePresetForm,
  closeCurvePresetMenu,
  commitTransferPrompt,
  curveState,
  customCurveSurfaceFromEvent,
  elements,
  editorState,
  endMacroDrag,
  ensureMacroConfigDom,
  getConfigBinding,
  hotkeyLearn,
  listState,
  openCurvePresetForm,
  removeCustomCurvePoint,
  renderButtonLightDropdown,
  renderConfigModal,
  renderConfigPreview,
  renderCurvePresetMenu,
  renderIndicatorDropdowns,
  saveConfigModal,
  setCurvePresetMenuOpen,
  startAuxLearn,
  startPrimaryLearn,
  stopAuxLearn,
  submitCurvePresetForm,
  syncButtonLightUi,
  syncFeedbackOutputUi,
  syncIndicatorUi,
  t,
  updateAuxLearnUi,
  updateCustomCurveFromPointer,
  updateFeedbackOutputFromFields,
  updateIndicatorFromFields,
  updateMacroDrag,
}) {
  function bindConfigModalUi() {
    const cancelAuxLearnFlow = () => {
      if (hotkeyLearn.isActive() || !editorState.bindingId) return;
      clearTransferPrompt();
      stopAuxLearn();
      renderConfigModal();
    };

    if (elements.bindingConfigButtonLightSelect && !listState.buttonLightDropdown) {
      listState.buttonLightDropdown = createSelectDropdownShell({
        selectEl: elements.bindingConfigButtonLightSelect,
        rootClass: "binding-config-light-dropdown settings-select-dropdown",
        title: t("bindings.toggleMuteLight"),
      });
      renderButtonLightDropdown();
    }
    for (const [selectEl, name, title] of [
      [elements.bindingConfigIndicatorMsgType, "indicatorMsgTypeDropdown", "bindings.indicatorMessageType"],
      [elements.bindingConfigFeedbackMsgType, "feedbackOutputMsgTypeDropdown", "bindings.feedbackMessageType"],
    ]) {
      if (!selectEl || listState[name]) continue;
      listState[name] = createSelectDropdownShell({
        selectEl,
        rootClass: "binding-config-light-dropdown settings-select-dropdown",
        title: t(title),
      });
      listState[name].button.dataset.i18nTitle = title;
    }
    renderIndicatorDropdowns();

    const close = () => closeConfigModal().catch((err) => console.error("Failed to close binding config:", err));
    lifetime.listen(elements.bindingConfigPanel, "click", (event) => {
      if (event.target === elements.bindingConfigPanel) close();
    });
    lifetime.listen(elements.bindingConfigClose, "click", close);
    ensureMacroConfigDom();
    lifetime.listen(elements.bindingConfigCancel, "click", close);
    lifetime.listen(elements.bindingConfigSave, "click", async () => {
      try {
        await saveConfigModal();
      } catch (error) {
        alertAction(t("dialogs.actionFailedTitle"), String(error));
      }
    });
    lifetime.listen(elements.bindingConfigName, "input", () => {
      const binding = getConfigBinding();
      if (!binding) return;
      binding.name = elements.bindingConfigName.value;
      renderConfigPreview();
    });
    lifetime.listen(elements.bindingConfigButtonLightSelect, "change", () => {
      const binding = getConfigBinding();
      if (!binding) return;
      const nextMode = elements.bindingConfigButtonLightSelect.value;
      if (nextMode === "Disabled") {
        binding.feedback_enabled = false;
      } else if (nextMode === "MappedWhenAssigned") {
        binding.feedback_enabled = true;
        binding.button_light_mode = "MappedWhenAssigned";
        binding.button_light_behavior = normalizeButtonLightBehavior(binding.button_light_behavior);
      } else {
        binding.feedback_enabled = true;
        binding.button_light_mode = "Activity";
        binding.button_light_behavior = normalizeButtonLightBehavior(nextMode);
      }
      syncButtonLightUi(binding);
      updateAuxLearnUi();
      renderConfigPreview();
    });
    lifetime.listen(elements.bindingConfigIndicatorMsgType, "change", updateIndicatorFromFields);
    lifetime.listen(elements.bindingConfigIndicatorChannel, "input", updateIndicatorFromFields);
    lifetime.listen(elements.bindingConfigIndicatorController, "input", updateIndicatorFromFields);
    lifetime.listen(elements.bindingConfigFeedbackMsgType, "change", updateFeedbackOutputFromFields);
    lifetime.listen(elements.bindingConfigFeedbackChannel, "input", updateFeedbackOutputFromFields);
    lifetime.listen(elements.bindingConfigFeedbackController, "input", updateFeedbackOutputFromFields);
    for (const button of [elements.bindingConfigPreviewLearnButton, elements.bindingConfigButtonLearnButton]) {
      lifetime.listen(button, "click", () => startPrimaryLearn());
    }
    lifetime.listen(document, "keydown", (event) => {
      if (!editorState.bindingId || event.key !== "Escape") return;
      if (editorState.transferPrompt || editorState.learnField || hotkeyLearn.isActive()) return;
      close();
    });
    lifetime.listen(elements.bindingConfigCustomReset, "click", () => {
      const binding = getConfigBinding();
      if (!binding) return;
      binding.custom_curve = presetCurvePoints(binding.fader_curve);
      curveState.selectedCustomCurvePresetId = null;
      closeCurvePresetForm();
      renderConfigModal();
    });
    lifetime.listen(elements.bindingConfigCurvePresetButton, "click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      setCurvePresetMenuOpen(!curveState.curvePresetMenuOpen);
    });
    lifetime.listen(elements.bindingConfigCurvePresetSearch, "input", () => {
      curveState.curvePresetSearchQuery = elements.bindingConfigCurvePresetSearch.value || "";
      renderCurvePresetMenu();
    });
    lifetime.listen(elements.bindingConfigCurvePresetSearch, "click", (event) => {
      event.stopPropagation();
    });
    lifetime.listen(elements.bindingConfigCurvePresetSave, "click", () => {
      const binding = getConfigBinding();
      if (!binding) return;
      openCurvePresetForm("save", activeCustomCurvePreset(binding));
    });
    lifetime.listen(elements.bindingConfigCurvePresetFormSave, "click", async () => {
      await submitCurvePresetForm();
    });
    lifetime.listen(elements.bindingConfigCurvePresetFormCancel, "click", () => {
      closeCurvePresetForm();
    });
    lifetime.listen(elements.bindingConfigCurvePresetForm, "click", (event) => {
      if (event.target === elements.bindingConfigCurvePresetForm) {
        closeCurvePresetForm();
      }
    });
    lifetime.listen(elements.bindingConfigCurvePresetName, "keydown", async (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        await submitCurvePresetForm();
      } else if (event.key === "Escape") {
        event.preventDefault();
        closeCurvePresetForm();
      }
    });

    lifetime.listen(elements.bindingConfigIndicatorLearn, "click", async () => {
      await startAuxLearn("indicator_control");
    });
    lifetime.listen(elements.bindingConfigFeedbackLearn, "click", async () => {
      const binding = getConfigBinding();
      if (!binding) return;
      binding.feedback_enabled = true;
      syncFeedbackOutputUi(binding);
      updateAuxLearnUi();
      renderConfigPreview();
      await startAuxLearn("indicator_control");
    });

    for (const [button, feedback, sync] of [
      [elements.bindingConfigIndicatorClear, false, syncIndicatorUi],
      [elements.bindingConfigFeedbackClear, true, syncFeedbackOutputUi],
    ]) {
      lifetime.listen(button, "click", () => {
        if (editorState.transferPrompt) return;
        const binding = getConfigBinding();
        if (!binding) return;
        if (feedback) binding.feedback_enabled = true;
        binding.indicator_control = null;
        editorState.acceptedTransfers.delete("indicator_control");
        sync(binding);
        renderConfigPreview();
      });
    }

    lifetime.listen(elements.learnPanel, "click", (event) => {
      if (event.target === elements.learnPanel) cancelAuxLearnFlow();
    });
    lifetime.listen(elements.learnPanelClose, "click", cancelAuxLearnFlow);
    lifetime.listen(elements.learnPanelCancel, "click", cancelAuxLearnFlow);
    lifetime.listen(elements.learnPanelConfirm, "click", async () => {
      if (!editorState.bindingId || !editorState.transferPrompt) return;
      await commitTransferPrompt();
    });

    lifetime.listen(elements.bindingConfigCurveCards, "pointerdown", (event) => {
      if (event.button !== 0) return;
      const target =
        event.target instanceof Element
          ? event.target.closest("circle.binding-config-curve-card-point")
          : null;
      if (target) {
        const card = target.closest(".binding-config-curve-card");
        if (!card || card.dataset.curve !== "Custom") return;
        const index = Number(target.dataset.pointIndex);
        if (!Number.isFinite(index)) return;
        event.preventDefault();
        event.stopPropagation();
        const surfaceEl = target.closest(".binding-config-curve-card-visual");
        if (!surfaceEl) return;
        curveState.customCurvePointer = { mode: "point", index, surfaceEl };
        target.setPointerCapture?.(event.pointerId);
        updateCustomCurveFromPointer(event);
        return;
      }

      const surfaceEl = customCurveSurfaceFromEvent(event);
      if (!surfaceEl || !event.altKey) return;
      const binding = getConfigBinding();
      const localPoint = binding ? localCustomCurvePoint(event, surfaceEl) : null;
      if (!binding || !localPoint) return;
      const points = curveEditorPoints(binding);
      const index = segmentIndexForCurveX(points, localPoint.x);
      if (index < 0) return;
      event.preventDefault();
      event.stopPropagation();
      curveState.customCurvePointer = { mode: "segment", index, surfaceEl };
      surfaceEl.setPointerCapture?.(event.pointerId);
      updateCustomCurveFromPointer(event);
    });

    lifetime.listen(elements.bindingConfigCurveCards, "dblclick", (event) => {
      addCustomCurvePoint(event);
    });

    lifetime.listen(elements.bindingConfigCurveCards, "contextmenu", (event) => {
      const target =
        event.target instanceof Element
          ? event.target.closest("circle.binding-config-curve-card-point")
          : null;
      if (!target) return;
      const card = target.closest(".binding-config-curve-card");
      if (!card || card.dataset.curve !== "Custom") return;
      const index = Number(target.dataset.pointIndex);
      if (!Number.isFinite(index)) return;
      removeCustomCurvePoint(index, event);
    });

    lifetime.listen(document, "click", (event) => {
      if (!editorState.bindingId) return;
      const curvePresetRoot = elements.bindingConfigCurvePresetRoot;
      if (elements.alertOverlay?.contains?.(event.target)) {
        return;
      }
      if (curvePresetRoot && !curvePresetRoot.contains(event.target)) {
        closeCurvePresetMenu();
      }
    });

    lifetime.listen(document, "pointermove", (event) => {
      updateMacroDrag(event);
      if (!curveState.customCurvePointer) return;
      updateCustomCurveFromPointer(event);
    });

    lifetime.listen(document, "pointerup", () => {
      endMacroDrag();
      curveState.customCurvePointer = null;
    });

    lifetime.listen(document, "pointercancel", () => {
      cancelMacroDrag();
      curveState.customCurvePointer = null;
    });
  }

  return { bindConfigModalUi };
}
