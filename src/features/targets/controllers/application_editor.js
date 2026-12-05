import { normalizeOpenApplicationMapping } from "../../../core/action_mappings.js";

export function createApplicationEditor({ elements, openTargetPanel, closeTargetPanel, pickOpenApplication, t }) {
  function openApplicationEditor(current, onSave, onBack) {
    const isCurrent = openTargetPanel([], null, null, () => false, t("targets.openApplication"), { onBack });
    const panel = elements.targetPanel;
    const list = elements.targetPanelList;
    if (!panel || !list) return;
    panel.classList.add("target-panel--application");
    let selected = normalizeOpenApplicationMapping(current);
    const form = document.createElement("form");
    form.className = "application-launch-editor";
    form.innerHTML = `
      <label class="application-launch-path">
        <span data-i18n="targets.application"></span><input type="text" readonly>
        <button type="button" class="binding-config-button binding-config-button--secondary" data-i18n="targets.chooseApplication"></button>
      </label>
      <label><span data-i18n="targets.applicationParameters"></span><input type="text"></label>
      <p data-i18n="targets.applicationParametersHelp"></p>
      <p class="application-launch-error hidden" role="alert"></p>
      <div class="application-launch-actions">
        <button type="button" class="binding-config-button binding-config-button--secondary" data-i18n="common.cancel"></button>
        <button type="submit" class="binding-config-button binding-config-button--primary" data-i18n="common.save"></button>
      </div>`;
    for (const element of form.querySelectorAll("[data-i18n]")) element.textContent = t(element.dataset.i18n);
    const path = form.querySelector("input[readonly]");
    const parameters = form.querySelector("input:not([readonly])");
    const browse = form.querySelector(".application-launch-path button");
    const cancel = form.querySelector(".application-launch-actions button[type=button]");
    const save = form.querySelector("button[type=submit]");
    const error = form.querySelector("[role=alert]");
    path.value = selected?.path || "";
    path.placeholder = t("targets.applicationNotSelected");
    parameters.value = selected?.arguments || "";
    parameters.placeholder = t("targets.applicationParametersPlaceholder");
    save.disabled = !selected;
    list.replaceChildren(form);
    browse.addEventListener("click", async () => {
      browse.disabled = true;
      error.classList.add("hidden");
      try {
        const picked = await pickOpenApplication();
        if (!isCurrent?.() || !picked) return;
        selected = picked;
        path.value = selected.path;
        save.disabled = false;
      } catch {
        error.textContent = t("targets.applicationPickFailed");
        error.classList.remove("hidden");
      } finally {
        browse.disabled = false;
      }
    });
    cancel.addEventListener("click", () => {
      if (onBack) onBack();
      else closeTargetPanel();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!selected || !isCurrent?.()) return;
      onSave(normalizeOpenApplicationMapping({ ...selected, arguments: parameters.value }));
      closeTargetPanel();
    });
    browse.focus();
  }
  return { openApplicationEditor };
}
