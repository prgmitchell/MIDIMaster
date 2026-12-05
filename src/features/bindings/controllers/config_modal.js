import {
  getBindingTargets as getTargets,
} from "../../../core/binding_model.js";
import {
  isSoundboardTarget,
  ensureBindingShape,
  isMacroTarget,
  ensureAuxShape,
  effectiveIsButton,
} from "../shape_helpers.js";
import { clonePlain, normalizeMacroDraftSteps } from "../macro_draft.js";

/** config modal workflow. */
export function createConfigModal({
  cancelMacroDrag,
  clearTransferPrompt,
  closeCurvePresetForm,
  closeCurvePresetMenu,
  curveState,
  elements,
  editorState,
  ensureMacroConfigDom,
  getBindings,
  getConfigBinding,
  hotkeyLearn,
  loadSoundboardAnalysis,
  macroState,
  renderConfigPreview,
  renderCurveCards,
  renderCustomCurveEditor,
  renderMacroEditor,
  renderModifiers,
  renderOutputs = () => {},
  renderSoundboardEditor,
  restoreConfigPreviewBindings,
  soundboardState,
  stopAuxLearn,
  stopConfigPreviewTimer,
  stopSoundboardPreview,
  syncButtonLightUi,
  syncCurvePresetToolbar,
  syncFeedbackOutputUi,
  t,
  updateAuxLearnUi,
}) {
  async function closeConfigModal({ commit = false } = {}) {
    await stopSoundboardPreview();
    soundboardState.analysisToken += 1;
    soundboardState.virtualAudioStatusToken += 1;
    soundboardState.analysis = null;
    soundboardState.analysisError = "";
    soundboardState.virtualAudioState = "loading";
    soundboardState.pointerHandle = null;
    hotkeyLearn.stop();
    stopAuxLearn();
    clearTransferPrompt();
    closeCurvePresetMenu();
    stopConfigPreviewTimer();
    curveState.customCurvePointer = null;
    curveState.curvePresetSearchQuery = "";
    closeCurvePresetForm();
    curveState.selectedCustomCurvePresetId = null;
    cancelMacroDrag();
    if (!commit) {
      await restoreConfigPreviewBindings();
    }
    editorState.previewAppliedBindings = null;
    editorState.pendingPreview = null;
    editorState.previewOriginalBindings = null;
    editorState.acceptedTransfers.clear();
    editorState.draft = null;
    editorState.bindingId = null;
    macroState.pageOpen = false;
    editorState.soundboardPageOpen = false;
    macroState.selectedPath = null;
    if (elements.bindingConfigPanel)
      elements.bindingConfigPanel.classList.add("hidden");
  }

  function getBindingById(bindingId) {
    return getBindings().find((binding) => binding.id === bindingId) || null;
  }

  function renderConfigModal() {
    const binding = getConfigBinding();
    if (!binding) {
      closeConfigModal().catch((err) =>
        console.error("Failed to close binding config:", err),
      );
      return;
    }
    const preserveMacroDraftSteps =
      macroState.pageOpen &&
      (binding.action === "Macro" || getTargets(binding).some(isMacroTarget))
        ? clonePlain(binding.macro_steps || [])
        : null;
    ensureAuxShape(binding);
    ensureBindingShape(binding);
    if (preserveMacroDraftSteps) {
      binding.macro_steps = normalizeMacroDraftSteps(preserveMacroDraftSteps);
    }
    ensureMacroConfigDom();
    const isButton = effectiveIsButton(binding);
    const isMacroBinding = isButton && binding.action === "Macro";
    const isSoundboardBinding =
      isButton &&
      (binding.action === "Soundboard" ||
        getTargets(binding).some(isSoundboardTarget));
    const showMacroPage = isMacroBinding && macroState.pageOpen;
    const showSoundboardPage =
      isSoundboardBinding && editorState.soundboardPageOpen;
    const showSpecialPage = showMacroPage || showSoundboardPage;
    if (elements.bindingConfigSave) elements.bindingConfigSave.disabled = false;
    if (elements.bindingConfigTitle) {
      elements.bindingConfigTitle.textContent = showMacroPage
        ? t("macro.configure")
        : showSoundboardPage
          ? t("soundboard.configure")
          : isButton
            ? t("bindings.buttonConfiguration")
            : t("bindings.faderConfiguration");
    }
    if (elements.bindingConfigBack) {
      elements.bindingConfigBack.classList.add("hidden");
      elements.bindingConfigBack.disabled = true;
    }
    const classes = elements.bindingConfigPanel?.classList;
    classes?.toggle("binding-config-panel--button", isButton);
    classes?.toggle("binding-config-panel--fader", !isButton);
    classes?.toggle("binding-config-panel--macro-page", showMacroPage);
    classes?.toggle("binding-config-panel--soundboard-page", showSoundboardPage);

    const hideButtonSettings = !isButton || showSpecialPage;
    const hideFaderSettings = isButton || showSpecialPage;
    for (const [section, hidden] of [
      [elements.bindingConfigName?.closest?.(".binding-config-section"), showSpecialPage],
      [elements.bindingConfigButtonLightSection, hideButtonSettings],
      [elements.bindingConfigButtonLearnSection, hideButtonSettings],
      [elements.bindingConfigMacroSummarySection, true],
      [elements.bindingConfigMacroSection, !showMacroPage],
      [elements.bindingConfigSoundboardSection, !showSoundboardPage],
      [elements.bindingConfigPreviewLearnShell, hideFaderSettings],
      [elements.bindingConfigCurveSection, hideFaderSettings],
      [elements.bindingConfigOutputsSection, hideFaderSettings],
      [elements.bindingConfigModifiersSection, hideFaderSettings],
    ]) {
      section?.classList.toggle("hidden", hidden);
    }
    if (elements.bindingConfigName)
      elements.bindingConfigName.value = binding.name?.trim() || "";
    if (isButton) {
      syncButtonLightUi(binding);
      if (showMacroPage) {
        renderMacroEditor(binding);
      } else if (showSoundboardPage) {
        renderSoundboardEditor(binding);
        if (
          soundboardState.analysis?.path !== binding.soundboard?.path &&
          !soundboardState.analysisError
        ) {
          loadSoundboardAnalysis(binding).catch(() => {});
        }
      } else if (elements.bindingConfigMacroList) {
        elements.bindingConfigMacroList.innerHTML = "";
        if (elements.bindingConfigMacroSummary)
          elements.bindingConfigMacroSummary.innerHTML = "";
      }
    } else {
      syncCurvePresetToolbar(binding);
      renderCurveCards();
      renderCustomCurveEditor();
      renderModifiers(binding);
      renderOutputs(binding);
      syncFeedbackOutputUi(binding);
    }
    renderConfigPreview();
    updateAuxLearnUi();
  }

  return { closeConfigModal, getBindingById, renderConfigModal };
}
