export function createProfileMenu({
  listProfilesWithDefault,
  closeProfileDropdown,
  createProfileByName,
  d,
  deleteProfileByName,
  exportProfileByName,
  getActiveProfileName,
  importProfileFromFile,
  loadProfileByName,
  setProfileSelection,
  t,
  updateProfileMenuSelection,
  viewState,
}) {
  async function refreshProfiles(preferredName = "") {
    const profiles = await listProfilesWithDefault();
    const selected = preferredName || (typeof getActiveProfileName === "function" && getActiveProfileName()) || "Default";
    const list = d.profileList;
    if (!list) return;
    const clone = (id) => document.getElementById(id).content.firstElementChild.cloneNode(true);

    const tools = clone("profile-menu-tools-template");
    const editor = tools.querySelector(".profile-menu-create-row");
    const input = editor.querySelector("input");
    const [create, importButton, exportButton] = editor.querySelectorAll("button");
    input.placeholder = t("profiles.newProfileName");
    create.textContent = t("profiles.create");
    importButton.title = t("profiles.importJson");
    importButton.setAttribute("aria-label", t("profiles.importProfile"));
    exportButton.title = t("profiles.exportNamed", { name: selected });
    exportButton.setAttribute("aria-label", t("profiles.exportCurrentNamed", { name: selected }));
    async function submit() {
      if (!(await createProfileByName(input.value))) return;
      input.value = "";
    }
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      submit();
    });
    for (const type of ["pointerdown", "mousedown"]) {
      editor.addEventListener(type, (event) => event.stopPropagation());
    }
    editor.addEventListener("click", (event) => {
      event.stopPropagation();
      const button = event.target.closest("button");
      if (button === create) submit();
      if (button === importButton) importProfileFromFile();
      if (button === exportButton) exportProfileByName(selected);
    });
    list.replaceChildren(tools);

    for (const profile of profiles) {
      const name = profile.name;
      const item = clone("profile-menu-row-template");
      item.dataset.profileName = name;
      item.classList.toggle("selected", name === selected);
      item.classList.toggle("confirming", viewState.pendingDeleteName === name);
      const [select, remove, cancel, confirm] = item.querySelectorAll("button");
      select.textContent = name;
      if (viewState.pendingDeleteName === name && name !== "Default") {
        remove.remove();
        cancel.textContent = t("common.cancel");
        confirm.textContent = t("common.delete");
      } else {
        cancel.remove();
        confirm.remove();
        remove.disabled = name === "Default";
      }
      item.addEventListener("click", async (event) => {
        const button = event.target.closest("button");
        if (!button) return;
        if (button === select) {
          viewState.pendingDeleteName = null;
          await loadProfileByName(name);
          closeProfileDropdown();
          return;
        }
        event.stopPropagation();
        if (button === remove && name === "Default") return;
        viewState.pendingDeleteName = button === remove ? name : null;
        if (button === confirm) await deleteProfileByName(name);
        else refreshProfiles(selected);
      });
      list.append(item);
    }
    setProfileSelection(selected);
    updateProfileMenuSelection(selected);
  }

  return { refreshProfiles };
}
