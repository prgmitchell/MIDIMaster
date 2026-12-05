import { createSoundboardConfig } from "./soundboard_config.js";
import { createSoundboardPreview } from "./soundboard_preview.js";

export function createSoundboardWorkspace(dependencies) {
  const preview = createSoundboardPreview({
    ...dependencies,
    renderSoundboardEditor: (...args) => editor.renderSoundboardEditor(...args),
  });
  const editor = createSoundboardConfig({ ...dependencies, ...preview });
  return {
    cancelSoundboardPreviewFrame: preview.cancelSoundboardPreviewFrame,
    showSoundboardAlreadyConfiguredError: preview.showSoundboardAlreadyConfiguredError,
    showSpecialActionConflictError: preview.showSpecialActionConflictError,
    stopSoundboardPreview: preview.stopSoundboardPreview,
    loadSoundboardOutputDevices: preview.loadSoundboardOutputDevices,
    loadSoundboardVirtualAudioStatus: preview.loadSoundboardVirtualAudioStatus,
    loadSoundboardAnalysis: editor.loadSoundboardAnalysis,
    renderSoundboardEditor: editor.renderSoundboardEditor,
  };
}
