import { createMacroTree } from "./macro_tree.js";
import { createMacroConfig } from "./macro_config.js";
import { createMacroDrag } from "./macro_drag.js";
import { createMacroCards } from "./macro_cards.js";
import { createMacroActionProperties } from "./macro_action_properties.js";
import { createMacroProperties } from "./macro_properties.js";
import { createMacroEditor } from "./macro_editor.js";

export function createMacroWorkspace(dependencies) {
  const tree = createMacroTree(dependencies);
  const renderMacroEditor = (...args) => editor.renderMacroEditor(...args);
  const config = createMacroConfig({ ...dependencies, ...tree, renderMacroEditor });
  const drag = createMacroDrag({ ...dependencies, ...tree, updateMacroDraft: config.updateMacroDraft });
  const cards = createMacroCards({
    ...dependencies,
    ...tree,
    createMacroDragHandle: drag.createMacroDragHandle,
    renderMacroEditor,
    updateMacroDraft: config.updateMacroDraft,
  });
  const actionProperties = createMacroActionProperties({
    ...dependencies,
    ...tree,
    ...config,
    renderMacroEditor,
  });
  const properties = createMacroProperties({
    ...dependencies,
    ...tree,
    ...cards,
    ...actionProperties,
    commitMacroDraftEdit: config.commitMacroDraftEdit,
    updateMacroDraft: config.updateMacroDraft,
    renderMacroEditor,
  });
  const editor = createMacroEditor({
    ...dependencies,
    ...tree,
    ...config,
    renderMacroProperties: properties.renderMacroProperties,
    renderMacroStepCard: cards.renderMacroStepCard,
  });
  return {
    macroPathForFirstStep: tree.macroPathForFirstStep,
    ensureMacroConfigDom: config.ensureMacroConfigDom,
    cancelMacroDrag: drag.cancelMacroDrag,
    endMacroDrag: drag.endMacroDrag,
    updateMacroDrag: drag.updateMacroDrag,
    renderMacroEditor: editor.renderMacroEditor,
  };
}
