import { renderLearnPanel } from "../../ui/learn_panel.js";

export function createLearnPanel({ elements, editorState, t, updateAuxLearnUi }) {
  function clearTransferPrompt() {
    editorState.transferPrompt = null;
  }

  function setTransferPrompt(nextPrompt) {
    editorState.transferPrompt = nextPrompt || null;
    updateAuxLearnUi();
  }

  function setActions(allowTransfer) {
    const { learnPanelCancel, learnPanelConfirm } = elements;
    if (learnPanelCancel) learnPanelCancel.textContent = t("common.cancel");
    if (learnPanelConfirm) {
      learnPanelConfirm.textContent = t("common.transfer");
      learnPanelConfirm.classList.toggle("hidden", !allowTransfer);
    }
  }

  function resetLearnPanelUi() {
    if (!elements.learnPanel) return;
    renderLearnPanel(elements, t, { message: t("bindings.learnMessage") });
    setActions(true);
  }

  function hideLearnPanel() {
    elements.learnPanel?.classList.add("hidden");
    resetLearnPanelUi();
  }

  function setLearnPanelWaiting() {
    renderLearnPanel(elements, t, { message: t("bindings.learnMessage") });
    elements.learnPanel?.classList.remove("hidden");
  }

  function setLearnPanelTransfer(message, { allowTransfer = true } = {}) {
    if (!elements.learnPanel) return;
    renderLearnPanel(elements, t, { message: message || "", transfer: true, allowTransfer });
    setActions(allowTransfer);
    elements.learnPanel.classList.remove("hidden");
  }

  return {
    clearTransferPrompt,
    setTransferPrompt,
    resetLearnPanelUi,
    hideLearnPanel,
    setLearnPanelWaiting,
    setLearnPanelTransfer,
  };
}
