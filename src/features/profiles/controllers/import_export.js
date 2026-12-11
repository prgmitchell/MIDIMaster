/** import export workflow. */
export function createImportExport({
  buildImportedProfileName,
  closeProfileDropdown,
  getActiveProfileName,
  invoke,
  loadProfileByName,
  normalizeProfileName,
  refreshProfiles,
  showAlert,
  showChoices,
  t,
  flushProfileSave,
  targetState,
}) {
  async function exportProfileByName(name) {
    const profileName = normalizeProfileName(name);
    if (!profileName) return;

    try {
      await flushProfileSave();
      if (profileName === getActiveProfileName()) await targetState.checkpoint();
      const savedPath = await invoke("export_current_profile", { profileName });
      if (savedPath) {
        showAlert(t("profiles.exportedTitle"), t("profiles.exportedMessage", { path: savedPath }));
      }
    } catch (error) {
      showAlert(t("profiles.exportFailedTitle"), String(error));
    }
  }

  async function importProfileFromFile() {
    try {
      const importedProfile = await invoke("import_profile_from_file");
      if (!importedProfile) return;

      const baseName = normalizeProfileName(importedProfile.name) || "Imported Profile";
      let nextName = baseName;

      const profiles = await invoke("list_profiles");
      const existingNames = new Set(
        (profiles || []).map((profile) => normalizeProfileName(profile?.name)).filter(Boolean),
      );

      if (existingNames.has(baseName)) {
        const choice = await showChoices({
          title: t("profiles.alreadyExistsTitle"),
          message: t("profiles.alreadyExistsMessage", { name: baseName }),
          options: [
            { id: "replace", label: t("profiles.replace"), variant: "primary" },
            { id: "keep_both", label: t("profiles.keepBoth"), variant: "secondary" },
            { id: "cancel", label: t("common.cancel"), variant: "secondary" },
          ],
        });
        if (choice === "cancel" || choice === "close") return;
        if (choice === "keep_both") {
          nextName = buildImportedProfileName(baseName, existingNames);
        }
      }

      const profileToSave = {
        ...importedProfile,
        name: nextName,
      };

      await flushProfileSave();
      await targetState.beforeSwitch();
      await invoke("save_profile", { profile: profileToSave, activate: false });
      await loadProfileByName(nextName, { checkpoint: false });
      await refreshProfiles(nextName);
      closeProfileDropdown();

      const message = nextName === baseName
        ? t("profiles.importedMessage", { name: nextName })
        : t("profiles.importedAsMessage", { name: nextName });
      showAlert(t("profiles.importedTitle"), message);
    } catch (error) {
      targetState.resume();
      showAlert(t("profiles.importFailedTitle"), String(error));
    }
  }

  return { exportProfileByName, importProfileFromFile };
}
