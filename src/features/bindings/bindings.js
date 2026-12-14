import { createFaderModifiers } from "./controllers/fader_modifiers.js";
import { createFaderOutputs } from "./controllers/fader_outputs.js";
import { createSoundboardWorkspace } from "./controllers/soundboard_workspace.js";
import { createCurvePresets } from "./controllers/curve_presets.js";
import { createCurveEditor } from "./controllers/curve_editor.js";
import { createMacroWorkspace } from "./controllers/macro_workspace.js";
import { createUiLifetime } from "../../app/ui_lifetime.js";
import { createConfigEvents } from "./controllers/config_events.js";
import { createListRenderer } from "./controllers/list_renderer.js";
import { createEditSession } from "./controllers/edit_session.js";
import { createMappingAssignment } from "./controllers/mapping_assignment.js";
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

function controlLabel(control) {
  const msgType = control?.msg_type || control?.msgType;
  const channel = control?.channel ?? "?";
  const controller = control?.controller ?? "?";
  if (msgType === "PitchBend" || controller === 224) {
    return `Ch ${channel} Pitch Bend`;
  }
  if (msgType === "Note") {
    return `Ch ${channel} Note ${controller}`;
  }
  if (msgType === "ProgramChange") {
    return `Ch ${channel} Program ${controller}`;
  }
  return `Ch ${channel} CC ${controller}`;
}

function unsetTargetSelect() {
  const select = document.createElement("select");
  const option = document.createElement("option");
  option.value = option.textContent = "Unset";
  select.appendChild(option);
  return select;
}

export function createBindingsFeature({
  invoke,
  dom: elements,
  getBindings = () => [],
  bindingFallbackName: fallbackNameFor = (_binding, index) => "Binding " + (index + 1),
  getMidiDeviceLabel: labelForMidiDevice = (id) => String(id || "").trim(),
  buildTargetSelect: buildTarget = unsetTargetSelect,
  getVolumeForTarget: getVol = () => null,
  getMuteForTarget: getMuted = () => false,
  i18n,
  bindingEdits,
  getFaderCurvePresets: getCurvePresets = () => [],
  saveFaderCurvePresets: saveCurvePresets = async (presets) => normalizeFaderCurvePresets(presets),
  selection = { editingId: null, pendingFocusId: null },
  bindingInteractionTimes,
  bindingLastValues,
  bindingMuteValues,
  getLiveMidiValueForControl: getLiveMidiValue = () => null,
  createTargetIcon: iconForTarget = () => document.createElement("span"),
  resolveOsdTarget: resolveTargetDisplay = () => null,
  showConfirm: confirmAction = async ({ message = "" } = {}) => window.confirm(message),
  showAlert: alertAction = (title, message) => window.alert([title, message].filter(Boolean).join("\n\n")),
}) {
  if (typeof invoke !== "function") {
    throw new Error("createBindingsFeature: invoke is required");
  }

  const lifetime = createUiLifetime();
  const SLIDER_ACTION_FLUSH_MS = 16;
  const sliderIntentSequenceByBinding = {};
  const pendingSliderActionsByBinding = new Map();
  const t = (key, params = {}) =>
    i18n && typeof i18n.t === "function" ? i18n.t(key, params) : String(key || "");
  if (!elements?.bindingsContainer) {
    throw new Error("createBindingsFeature: dom.bindingsContainer is required");
  }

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

  const bindingDragController = createBindingDragController({
    container: elements.bindingsContainer,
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
    isBindingDragActive,
  } = bindingDragController;
  const getSearchQuery = () =>
    String(elements.bindingSearchInput?.value || "")
      .trim()
      .toLowerCase();
  const bindingRenderModel = createBindingRenderModel({
    fallbackNameFor,
    labelForControl: controlLabel,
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
        const pendingId = selection.pendingFocusId;
        if (!pendingId) return;
        if (Date.now() < listState.suppressPendingFocusClearUntil) {
          return;
        }
        const target = event.target;
        if (target && target.classList?.contains("binding-name-input")) {
          return;
        }
        selection.pendingFocusId = null;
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
      if (editorState.bindingId) modal.renderConfigModal();
    });
    listControls.queueBindingsScrollLayoutSync();
    midiLearn.updateAuxLearnUi();
  }

  const getConfigBinding = () => editorState.draft;
  const getBindingById = (id) => getBindings().find((binding) => binding.id === id) || null;
  const editorView = { elements, editorState, listState, t, lifetime, getConfigBinding, getBindingById };
  const listValues = { bindingLastValues, bindingMuteValues, bindingInteractionTimes, getMuted, getVol };

  const listControls = createListControls({
    ...editorView,
    selection,
    alertAction,
    bindingMatchesTypeFilter,
    bindingObjectIdentities,
    bindingSnapshotKey: (...args) => editPreview.bindingSnapshotKey(...args),
    bindingsCard,
    invoke,
    normalizeBindingTypeFilter,
    renderBindings: (...args) => renderBindings(...args),
    renderedBindings,
  });

  const valueDisplay =
    createValueDisplay({
      ...listValues,
      getBindingById,
      getLiveMidiValue,
      renderedBindings,
    });

  const feedback = createFeedbackEditor({
    ...editorView,
    invoke,
    renderConfigPreview: (...args) => preview.renderConfigPreview(...args),
    updateAuxLearnUi: (...args) => midiLearn.updateAuxLearnUi(...args),
  });

  const liveValues = createLiveValues({
    ...editorView,
    ...listValues,
    SLIDER_ACTION_FLUSH_MS,
    invoke,
    pendingSliderActionsByBinding,
    renderPreviewTarget: (...args) => preview.renderPreviewTarget(...args),
    renderedBindings,
    syncButtonVisualState: valueDisplay.syncButtonVisualState,
  });

  const learnPanel = createLearnPanel({
    ...editorView,
    updateAuxLearnUi: (...args) => midiLearn.updateAuxLearnUi(...args),
  });

  const macros = createMacroWorkspace({
    ...editorView,
    buildTarget,
    macroState,
    renderConfigModal: (...args) => modal.renderConfigModal(...args),
    renderConfigPreview: (...args) => preview.renderConfigPreview(...args),
    resolveTargetDisplay,
    startHotkeyLearn,
  });

  const modifiers = createFaderModifiers({
    ...editorView,
    startAuxLearn: (...args) => assignment.startAuxLearn(...args),
    renderMidiMappingSummary: (...args) => midiLearn.renderMidiMappingSummary(...args),
  });

  const outputs = createFaderOutputs({
    ...editorView,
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
    getConfigBinding,
    editorState,
    getBindings,
    renderBindings: (...args) => renderBindings(...args),
    renderConfigPreview: (...args) => preview.renderConfigPreview(...args),
  });

  const preview = createConfigPreview({
    ...midiLearn,
    ...editorView,
    ...listValues,
    getLiveMidiValue,
    iconForTarget,
    labelForControl: controlLabel,
    parseDisplayTags: editPreview.parseDisplayTags,
    resolveTargetDisplay,
  });

  const curveOptions = {
    alertAction,
    confirmAction,
    curveState,
    ...editorView,
    getCurvePresets,
    renderConfigModal: (...args) => modal.renderConfigModal(...args),
    renderConfigPreview: preview.renderConfigPreview,
    saveCurvePresets,
    setActionIcon: liveValues.setActionIcon,
  };
  const presets = createCurvePresets(curveOptions);
  const curves = { ...presets, ...createCurveEditor({ ...curveOptions, ...presets }) };

  const soundboard = createSoundboardWorkspace({
    ...editorView,
    alertAction,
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
    hotkeyLearn,
    macroState,
    renderConfigPreview: preview.renderConfigPreview,
    renderModifiers: modifiers.renderModifiers,
    renderOutputs: outputs.renderOutputs,
    soundboardState,
    syncButtonLightUi: feedback.syncButtonLightUi,
    syncFeedbackOutputUi: feedback.syncFeedbackOutputUi,
  });

  const assignment = createMappingAssignment({
    ...learnPanel,
    ...modal,
    ...midiLearn,
    ...editorView,
    applyPrimaryControlPreview: editPreview.applyPrimaryControlPreview,
    getBindings,
    invoke,
    normalizeIndicatorControl: feedback.normalizeIndicatorControl,
    renderConfigPreview: preview.renderConfigPreview,
  });

  const session = createEditSession({
    ...modal,
    ...soundboard,
    ...editorView,
    selection,
    bindingEdits,
    getBindings,
    isBindingDragActive,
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
    selection,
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
    clearTransferPrompt: learnPanel.clearTransferPrompt,
    curveState,
    hotkeyLearn,
    renderConfigPreview: preview.renderConfigPreview,
    saveConfigModal: session.saveConfigModal,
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
    hasMidiMappingDraft: () => Boolean(editorState.bindingId),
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
