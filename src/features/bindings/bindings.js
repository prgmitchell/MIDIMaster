import { createFaderModifiers } from "./controllers/fader_modifiers.js";
import { createFaderOutputs } from "./controllers/fader_outputs.js";
import { createSoundboardWorkspace } from "./controllers/soundboard_workspace.js";
import { createCurveWorkspace } from "./controllers/curve_workspace.js";
import { createMacroWorkspace } from "./controllers/macro_workspace.js";
import { createUiLifetime } from "../../app/ui_lifetime.js";
import { createConfigEvents } from "./controllers/config_events.js";
import { createListRenderer } from "./controllers/list_renderer.js";
import { createEditSession } from "./controllers/edit_session.js";
import { createMappingAssignment } from "./controllers/mapping_assignment.js";
import { createAuxiliaryModes } from "./controllers/auxiliary_modes.js";
import { createConfigModal } from "./controllers/config_modal.js";

import { createConfigPreview } from "./controllers/config_preview.js";
import { createEditPreview } from "./controllers/edit_preview.js";
import { createMidiLearn } from "./controllers/midi_learn.js";

import { createLearnPanel } from "./controllers/learn_panel.js";
import { createLiveValues } from "./controllers/live_values.js";
import { createFeedbackEditor } from "./controllers/feedback_editor.js";
import { createValueDisplay } from "./controllers/value_display.js";
import { createListControls } from "./controllers/list_controls.js";

import { effectiveIsButton, muteBehaviorLabel } from "./shape_helpers.js";
import { getBindingTargets as getTargets } from "../../core/binding_model.js";

import { normalizeFaderCurvePresets } from "./fader_curve_presets.js";

import { createBindingDomIndex } from "../../app/binding_dom_index.js";

import { createBindingDragController } from "./binding_drag.js";
import { createHotkeyLearnController } from "./hotkey_learn.js";
import { createBindingRenderModel } from "./render_model.js";

export function createBindingsFeature({
  invoke,
  dom,
  getBindings: readBindings,
  bindingFallbackName,
  controlLabel,
  getMidiDeviceLabel,
  buildTargetSelect,
  getVolumeForTarget,
  getMuteForTarget,
  i18n,
  bindingEdits,
  getFaderCurvePresets,
  saveFaderCurvePresets,
  getEditingBindingId,
  setEditingBindingId,
  getPendingFocusBindingId,
  setPendingFocusBindingId,
  getDragState,
  setDragState,
  bindingInteractionTimes,
  bindingLastValues,
  bindingMuteValues,
  getLiveMidiValueForControl,
  createTargetIcon,
  resolveOsdTarget,
  showConfirm,
  showAlert,
}) {
  if (typeof invoke !== "function") {
    throw new Error("createBindingsFeature: invoke is required");
  }

  const lifetime = createUiLifetime();
  const SLIDER_ACTION_FLUSH_MS = 16;
  const sliderIntentSequenceByBinding = {};
  const pendingSliderActionsByBinding = new Map();
  const elements = dom && typeof dom === "object" ? dom : {};
  const t = (key, params = {}) =>
    i18n && typeof i18n.t === "function" ? i18n.t(key, params) : String(key || "");
  if (!elements.bindingsContainer) {
    throw new Error("createBindingsFeature: dom.bindingsContainer is required");
  }

  const getBindings = typeof readBindings === "function" ? readBindings : () => [];
  const listState = {
    buttonLightDropdown: null,
    indicatorMsgTypeDropdown: null,
    feedbackOutputMsgTypeDropdown: null,
    bindingTypeFilter: "all",
    compactBindings: false,
    bindingDensitySaveSequence: 0,
    bindingsScrollbarWidth: 0,
    bindingsLayoutSyncQueued: false,
    pendingRevealBindingId: null,
    nextBindingObjectIdentity: 1,
    pendingRerender: false,
    suppressPendingFocusClearUntil: 0,
  };


  const fallbackNameFor =
    typeof bindingFallbackName === "function" ? bindingFallbackName : (_b, i) => `Binding ${i + 1}`;
  const labelForControl =
    typeof controlLabel === "function"
      ? controlLabel
      : (c) => {
          const msgType = String(c?.msg_type || c?.msgType || "ControlChange");
          const label =
            msgType === "PitchBend"
              ? "Pitch Bend"
              : msgType === "Note"
                ? "Note"
                : msgType === "ProgramChange"
                  ? "Program"
                  : "CC";
          return `Ch ${c?.channel ?? "?"} ${label} ${msgType === "PitchBend" ? "" : (c?.controller ?? "?")}`.trim();
        };
  const labelForMidiDevice =
    typeof getMidiDeviceLabel === "function"
      ? getMidiDeviceLabel
      : (deviceId) => String(deviceId || "").trim();

  const buildTarget =
    typeof buildTargetSelect === "function"
      ? buildTargetSelect
      : () => {
          const s = document.createElement("select");
          const o = document.createElement("option");
          o.value = "Unset";
          o.textContent = "Unset";
          s.appendChild(o);
          return s;
        };

  const getVol = typeof getVolumeForTarget === "function" ? getVolumeForTarget : () => null;
  const getMuted = typeof getMuteForTarget === "function" ? getMuteForTarget : () => false;
  const getLiveMidiValue =
    typeof getLiveMidiValueForControl === "function" ? getLiveMidiValueForControl : () => null;
  const getCurvePresets = typeof getFaderCurvePresets === "function" ? getFaderCurvePresets : () => [];
  const saveCurvePresets =
    typeof saveFaderCurvePresets === "function"
      ? saveFaderCurvePresets
      : async (presets) => normalizeFaderCurvePresets(presets);
  const iconForTarget =
    typeof createTargetIcon === "function" ? createTargetIcon : () => document.createElement("span");
  const resolveTargetDisplay = typeof resolveOsdTarget === "function" ? resolveOsdTarget : () => null;
  const confirmAction =
    typeof showConfirm === "function"
      ? showConfirm
      : async ({ message = "" } = {}) => {
          if (typeof window !== "undefined" && typeof window.confirm === "function") {
            return window.confirm(message);
          }
          return false;
        };
  const alertAction =
    typeof showAlert === "function"
      ? showAlert
      : (title = "", message = "") => {
          if (typeof window !== "undefined" && typeof window.alert === "function") {
            window.alert([title, message].filter(Boolean).join("\n\n"));
          }
        };
  const getEditingId = typeof getEditingBindingId === "function" ? getEditingBindingId : () => null;
  const setEditingId = typeof setEditingBindingId === "function" ? setEditingBindingId : () => {};
  const getPendingFocusId =
    typeof getPendingFocusBindingId === "function" ? getPendingFocusBindingId : () => null;
  const setPendingFocusId =
    typeof setPendingFocusBindingId === "function" ? setPendingFocusBindingId : () => {};

  const getDrag = typeof getDragState === "function" ? getDragState : () => null;
  const setDrag = typeof setDragState === "function" ? setDragState : () => {};
  const bindingDragController = createBindingDragController({
    container: elements.bindingsContainer,
    getDragState: getDrag,
    setDragState: setDrag,
    getBindings,
    bindingEdits,
    renderBindings: () => renderBindings(),
    flushPendingRerender: () => session.flushPendingRerender(),
  });
  const {
    start: startBindingDrag,
    update: updateBindingDrag,
    end: endBindingDrag,
    cancel: cancelBindingDrag,
  } = bindingDragController;
  const getSearchQuery = () =>
    String(elements.bindingSearchInput?.value || "")
      .trim()
      .toLowerCase();
  const bindingRenderModel = createBindingRenderModel({
    fallbackNameFor,
    labelForControl,
    displayModeName,
    getTargets,
    isButtonBinding: effectiveIsButton,
  });
  const normalizeBindingTypeFilter = bindingRenderModel.normalizeTypeFilter;
  const bindingMatchesTypeFilter = bindingRenderModel.matchesTypeFilter;
  const bindingSearchText = bindingRenderModel.searchText;

  const bindingsCard = elements.bindingsContainer.closest?.(".bindings-card") || null;

  const renderedBindings = createBindingDomIndex();
  const bindingObjectIdentities = new WeakMap();

  function displayModeName(binding) {
    if (effectiveIsButton(binding) && binding?.action === "ToggleMute") {
      return muteBehaviorLabel(binding?.mute_behavior);
    }
    if (effectiveIsButton(binding)) return muteBehaviorLabel(binding?.mute_behavior);
    return binding?.mode === "Relative" ? "Relative" : "Absolute";
  }

  const editorState = {
    acceptedTransfers: new Map(),
    bindingId: null,
    draft: null,
    soundboardPageOpen: false,
    previewOriginalBindings: null,
    previewAppliedBindings: null,
    pendingPreview: null,
    learnField: null,
    learnSession: null,
    transferPrompt: null,
    previewTimer: null,
  };

  const macroState = {
    pageOpen: false,
    selectedPath: null,
    pendingSelectedScroll: false,
    macroDragState: null,
  };

  const soundboardState = {
    analysis: null,
    analysisError: "",
    analysisToken: 0,
    previewState: "stopped",
    previewStartedAt: 0,
    previewElapsedMs: 0,
    previewAnimationFrame: null,
    outputDevices: [],
    outputDevicesLoaded: false,
    outputDropdown: null,
    virtualAudioState: "loading",
    virtualAudioStatusToken: 0,
    pointerHandle: null,
  };

  const curveState = {
    customCurvePointer: null,
    curvePresetMenuOpen: false,
    curvePresetSearchQuery: "",
    curvePresetFormMode: null,
    curvePresetFormPresetId: null,
    selectedCustomCurvePresetId: null,
  };

  const nameDrafts = new Map();

  const defaultLearnPanelTitle = () => t("bindings.waitingMidiTitle");
  const defaultLearnPanelMessage = () => t("bindings.learnMessage");
  const hotkeyLearn = createHotkeyLearnController({
    dom: elements,
    translate: t,
    canStart: () => !editorState.transferPrompt && !editorState.learnField,
  });
  const startHotkeyLearn = (binding) => hotkeyLearn.start(binding);

  let uiBound = false;

  function bindUi() {
    if (uiBound) return;
    uiBound = true;

    lifetime.listen(
      document,
      "pointerdown",
      (event) => {
        const pendingId = getPendingFocusId();
        if (!pendingId) return;
        if (Date.now() < listState.suppressPendingFocusClearUntil) {
          return;
        }
        const target = event.target;
        if (target && target.classList?.contains("binding-name-input")) {
          return;
        }
        setPendingFocusId(null);
      },
      true,
    );

    bindConfigModalUi();
    modifiers.bindModifiersUi();
    outputs.bindOutputsUi();
    listControls.bindBindingTypeFilterUi();
    listControls.bindBindingDensityUi();
    lifetime.listen(elements.bindingSearchInput, "input", () => {
      renderBindings();
    });
    lifetime.listen(window, "resize", () => {
      listState.bindingsScrollbarWidth = 0;
      listControls.queueBindingsScrollLayoutSync();
    });
    lifetime.listen(window, "midimaster:locale-changed", () => {
      listControls.updateBindingTypeFilterUi();
      renderBindings();
      learnPanel.resetLearnPanelUi();
      modal.renderConfigModal();
    });
    listControls.queueBindingsScrollLayoutSync();
    midiLearn.updateAuxLearnUi();
  }

  const editorView = { elements, editorState, listState, t };
  const listValues = { bindingLastValues, bindingMuteValues, bindingInteractionTimes, getMuted, getVol };
  const listSelection = { getEditingId, setEditingId, getPendingFocusId, setPendingFocusId };

  const listControls = createListControls({
    ...editorView,
    ...listSelection,
    lifetime,
    alertAction,
    bindingMatchesTypeFilter,
    bindingObjectIdentities,
    bindingSnapshotKey: (...args) => editPreview.bindingSnapshotKey(...args),
    bindingsCard,
    getBindingById: (...args) => modal.getBindingById(...args),
    invoke,
    normalizeBindingTypeFilter,
    renderBindings: (...args) => renderBindings(...args),
    renderedBindings,
  });

  const valueDisplay =
    createValueDisplay({
      ...listValues,
      getBindingById: (...args) => modal.getBindingById(...args),
      getLiveMidiValue,
      renderedBindings,
    });

  const feedback = createFeedbackEditor({
    ...editorView,
    lifetime,
    invoke,
    getConfigBinding: (...args) => midiLearn.getConfigBinding(...args),
    renderConfigPreview: (...args) => preview.renderConfigPreview(...args),
    updateAuxLearnUi: (...args) => midiLearn.updateAuxLearnUi(...args),
  });

  const liveValues = createLiveValues({
    ...editorView,
    ...listValues,
    SLIDER_ACTION_FLUSH_MS,
    getBindingById: (...args) => modal.getBindingById(...args),
    getConfigBinding: (...args) => midiLearn.getConfigBinding(...args),
    invoke,
    pendingSliderActionsByBinding,
    renderPreviewTarget: (...args) => preview.renderPreviewTarget(...args),
    renderedBindings,
    syncButtonVisualState: valueDisplay.syncButtonVisualState,
  });

  const learnPanel = createLearnPanel({
    ...editorView,
    defaultLearnPanelMessage,
    defaultLearnPanelTitle,
    updateAuxLearnUi: (...args) => midiLearn.updateAuxLearnUi(...args),
  });

  const macros = createMacroWorkspace({
    buildTarget,
    elements,
    getConfigBinding: (...args) => midiLearn.getConfigBinding(...args),
    lifetime,
    macroState,
    renderConfigModal: (...args) => modal.renderConfigModal(...args),
    renderConfigPreview: (...args) => preview.renderConfigPreview(...args),
    resolveTargetDisplay,
    startHotkeyLearn,
    t,
  });

  const modifiers = createFaderModifiers({
    ...editorView,
    getConfigBinding: (...args) => midiLearn.getConfigBinding(...args),
    lifetime,
    startAuxLearn: (...args) => assignment.startAuxLearn(...args),
    renderMidiMappingSummary: (...args) => midiLearn.renderMidiMappingSummary(...args),
  });

  const outputs = createFaderOutputs({
    ...editorView,
    getConfigBinding: (...args) => midiLearn.getConfigBinding(...args),
    lifetime,
    startAuxLearn: (...args) => assignment.startAuxLearn(...args),
    syncFeedbackOutputUi: feedback.syncFeedbackOutputUi,
    labelForMidiDevice,
  });

  const midiLearn = createMidiLearn({
    ...modifiers,
    ...editorView,
    hideLearnPanel: learnPanel.hideLearnPanel,
    labelForMidiDevice,
    renderConfigPreview: (...args) => preview.renderConfigPreview(...args),
    syncFeedbackControllerInputState: feedback.syncFeedbackControllerInputState,
    updateOutputLearnUi: outputs.updateOutputLearnUi,
  });

  const editPreview = createEditPreview({
    bindingEdits,
    editorState,
    getBindings,
    getConfigBinding: midiLearn.getConfigBinding,
    renderBindings: (...args) => renderBindings(...args),
    renderConfigPreview: (...args) => preview.renderConfigPreview(...args),
  });

  const preview = createConfigPreview({
    ...midiLearn,
    ...editorView,
    ...listValues,
    getLiveMidiValue,
    iconForTarget,
    labelForControl,
    parseDisplayTags: editPreview.parseDisplayTags,
    resolveTargetDisplay,
  });

  const curves = createCurveWorkspace({
    alertAction,
    confirmAction,
    curveState,
    elements,
    getConfigBinding: midiLearn.getConfigBinding,
    getCurvePresets,
    renderConfigModal: (...args) => modal.renderConfigModal(...args),
    renderConfigPreview: preview.renderConfigPreview,
    saveCurvePresets,
    setActionIcon: liveValues.setActionIcon,
    t,
  });

  const soundboard = createSoundboardWorkspace({
    ...editorView,
    alertAction,
    getConfigBinding: midiLearn.getConfigBinding,
    invoke,
    soundboardState,
    updateSliderFill: liveValues.updateSliderFill,
  });

  const modal = createConfigModal({
    ...macros,
    ...curves,
    ...midiLearn,
    ...soundboard,
    ...editPreview,
    ...editorView,
    clearTransferPrompt: learnPanel.clearTransferPrompt,
    curveState,
    getBindings,
    hotkeyLearn,
    macroState,
    renderConfigPreview: preview.renderConfigPreview,
    renderModifiers: modifiers.renderModifiers,
    renderOutputs: outputs.renderOutputs,
    soundboardState,
    syncButtonLightUi: (...args) => modes.syncButtonLightUi(...args),
    syncFeedbackOutputUi: feedback.syncFeedbackOutputUi,
  });

  const modes = createAuxiliaryModes({
    ...feedback,
    ...editorView,
  });

  const assignment = createMappingAssignment({
    ...learnPanel,
    ...modal,
    ...midiLearn,
    t,
    applyPrimaryControlPreview: editPreview.applyPrimaryControlPreview,
    editorState,
    getBindings,
    invoke,
    normalizeIndicatorControl: feedback.normalizeIndicatorControl,
    renderConfigPreview: preview.renderConfigPreview,
  });

  const session = createEditSession({
    ...modal,
    ...soundboard,
    ...editorView,
    ...listSelection,
    bindingEdits,
    getBindings,
    getConfigBinding: midiLearn.getConfigBinding,
    getDrag,
    macroPathForFirstStep: macros.macroPathForFirstStep,
    macroState,
    renderBindings: (...args) => renderBindings(...args),
    soundboardState,
    startConfigPreviewTimer: editPreview.startConfigPreviewTimer,
  });

  const { renderBindings } = createListRenderer({
    ...session,
    ...listControls,
    ...valueDisplay,
    ...liveValues,
    ...soundboard,
    ...editorView,
    ...listValues,
    ...listSelection,
    bindingMatchesTypeFilter,
    bindingSearchText,
    buildTarget,
    confirmAction,
    fallbackNameFor,
    bindingEdits,
    getBindings,
    getSearchQuery,
    invoke,
    nameDrafts,
    renderedBindings,
    sliderIntentSequenceByBinding,
    startBindingDrag,
    startHotkeyLearn,
  });

  const { bindConfigModalUi } = createConfigEvents({
    ...curves,
    ...macros,
    ...modal,
    ...assignment,
    ...midiLearn,
    ...feedback,
    ...editorView,
    alertAction,
    lifetime,
    clearTransferPrompt: learnPanel.clearTransferPrompt,
    curveState,
    hotkeyLearn,
    renderConfigPreview: preview.renderConfigPreview,
    saveConfigModal: session.saveConfigModal,
    syncButtonLightUi: modes.syncButtonLightUi,
  });

  function dispose() {
    lifetime.dispose();
    modifiers.disposeModifiers();
    outputs.disposeOutputs();
    hotkeyLearn.stop();
    midiLearn.stopAuxLearn();
    editPreview.stopConfigPreviewTimer();
    void soundboard.stopSoundboardPreview();
    soundboard.cancelSoundboardPreviewFrame();
    macros.cancelMacroDrag();
    cancelBindingDrag();
    pendingSliderActionsByBinding.forEach((entry) => clearTimeout(entry.timer));
    pendingSliderActionsByBinding.clear();
  }

  return {
    dispose,
    bindUi,
    updateSliderFill: liveValues.updateSliderFill,
    setSliderVolume: liveValues.setSliderVolume,
    isBindingInteractionActive: liveValues.isBindingInteractionActive,
    isInlineNameEditingActive: session.isInlineNameEditingActive,
    requestSafeRerender: session.requestSafeRerender,
    flushPendingRerender: session.flushPendingRerender,
    updateBindingValues: liveValues.updateBindingValues,
    updateBindingTargetDisplays: liveValues.updateBindingTargetDisplays,
    setMuteButtonState: liveValues.setMuteButtonState,
    syncButtonVisualState: valueDisplay.syncButtonVisualState,
    setButtonVisualState: valueDisplay.setButtonVisualState,
    getRenderedBindingRefs: (bindingId) => renderedBindings.get(bindingId),
    hasMidiMappingDraft: () => Boolean(editorState.bindingId || listState.editingId),
    getRenderedBindingIndex: () => renderedBindings,
    queueBindingReveal: listControls.queueBindingReveal,
    openBindingTargetPicker: listControls.openBindingTargetPicker,
    beginBindingEdit: session.beginBindingEdit,
    setCompactBindings: listControls.setCompactBindings,
    renderBindings,
    startBindingDrag,
    updateBindingDrag,
    endBindingDrag,
    cancelBindingDrag,
  };
}
