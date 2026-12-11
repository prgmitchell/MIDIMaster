// New bindings and mapping transfers use the same MIDI prompt.
export function renderLearnPanel(elements, t, { message, transfer = false, allowTransfer = true } = {}) {
  const { learnPanel, learnPanelTitle, learnPanelMessage, learnPanelSpinner, learnPanelActions } = elements;
  if (!learnPanel) return;
  if (learnPanelTitle) {
    learnPanelTitle.textContent = transfer && allowTransfer
      ? t("bindings.transferMapping")
      : t("bindings.waitingMidiTitle");
  }
  if (learnPanelMessage && message !== undefined) learnPanelMessage.textContent = message;
  learnPanelSpinner?.classList.toggle("hidden", transfer);
  learnPanelActions?.classList.toggle("hidden", !transfer);
}
