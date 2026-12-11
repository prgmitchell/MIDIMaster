/** create row name workflow. */
export function createRowNameController({
  beginBindingEdit,
  fallbackNameFor,
  bindingEdits,
  flushPendingRerender,
  selection,
  nameDrafts,
  t,
}) {
  function createRowName(binding, index) {
    const fallbackName = fallbackNameFor(binding, index);
    const isEditing = binding.id === selection.editingId;
    let nameInput = null;
    let nameField = null;

    if (isEditing) {
      nameInput = document.createElement("input");
      nameInput.className = "binding-name-input";
      nameInput.dataset.bindingId = String(binding.id || "");
      nameInput.name = `binding-name-${binding.id || "new"}`;
      nameInput.autocomplete = "new-password";
      nameInput.autocorrect = "off";
      nameInput.autocapitalize = "off";
      nameInput.spellcheck = false;
      nameInput.setAttribute("data-lpignore", "true");
      nameInput.value = (nameDrafts.get(binding.id) ?? binding.name?.trim()) || fallbackName;
      ["pointerdown", "mousedown", "click"].forEach((eventName) => {
        nameInput.addEventListener(eventName, (event) => {
          event.stopPropagation();
        });
      });
      nameInput.addEventListener("input", () => {
        nameDrafts.set(binding.id, nameInput.value);
        if (binding.id === selection.pendingFocusId) {
          selection.pendingFocusId = null;
        }
      });
      nameInput.addEventListener("keydown", (event) => {
        if (binding.id === selection.pendingFocusId && event.key.length === 1) {
          selection.pendingFocusId = null;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          nameInput.blur();
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          nameDrafts.delete(binding.id);
          selection.editingId = null;
          selection.pendingFocusId = null;
          flushPendingRerender({ fallbackRender: true });
        }
      });
      nameInput.addEventListener("blur", async () => {
        if (binding.id !== selection.editingId) {
          return;
        }
        // While pending auto-focus is active for a newly created binding,
        // ignore transient blur events from background rerenders/feedback updates.
        if (binding.id === selection.pendingFocusId) {
          return;
        }
        // A rerender can briefly blur/recreate the input. Wait one tick and
        // only commit if we are no longer editing a binding-name input.
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (binding.id !== selection.editingId) {
          return;
        }
        if (binding.id === selection.pendingFocusId) {
          return;
        }
        const activeEl = document.activeElement;
        if (activeEl && activeEl.classList?.contains("binding-name-input")) {
          return;
        }
        const draftValue = nameDrafts.get(binding.id);
        const trimmedName = (draftValue ?? nameInput.value).trim();
        nameDrafts.delete(binding.id);
        const draft = { ...binding, name: trimmedName || fallbackName };
        selection.editingId = null;
        selection.pendingFocusId = null;
        try {
          await bindingEdits.save(binding, draft);
        } catch (error) {
          console.error("Failed to rename binding:", error);
        } finally {
          flushPendingRerender({ fallbackRender: true });
        }
      });
      nameField = nameInput;
    } else {
      const nameLabel = document.createElement("div");
      nameLabel.className = "binding-name";
      nameLabel.textContent = binding.name?.trim() || fallbackName;
      nameLabel.title = t("bindings.doubleClickRename");
      nameLabel.addEventListener("mousedown", (event) => {
        event.stopPropagation();
      });
      nameLabel.addEventListener("dblclick", (event) => {
        event.preventDefault();
        event.stopPropagation();
        beginBindingEdit(binding.id, true);
      });
      nameField = nameLabel;
    }

    return { nameInput, nameField };
  }

  return { createRowName };
}
