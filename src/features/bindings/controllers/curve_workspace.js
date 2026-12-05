import { createCurvePresets } from "./curve_presets.js";
import { createCurveEditor } from "./curve_editor.js";

export function createCurveWorkspace(dependencies) {
  const presets = createCurvePresets(dependencies);
  const editor = createCurveEditor({
    ...dependencies,
    closeCurvePresetForm: presets.closeCurvePresetForm,
    syncCurvePresetToolbar: presets.syncCurvePresetToolbar,
  });
  return { ...presets, ...editor };
}
