import { buildPersistedMidiPreference } from "../../core/midi_preferences.js";
import { createUiLifetime } from "../../app/ui_lifetime.js";
import { createImportExport } from "./controllers/import_export.js";
import { createProfileMenu } from "./controllers/profile_menu.js";
import { createProfileLoading } from "./controllers/profile_loading.js";
import { createPersistence } from "./controllers/persistence.js";
import { createProfileTargetState } from "./controllers/target_state.js";
import { DEFAULT_OSD_SETTINGS, toPersistedOsdSettings } from "../../core/osd_settings.js";
import { closeAllDropdowns } from "../ui/dropdown_badges.js";

export function createProfilesFeature(services) {
  const { invoke, i18n: { t }, dom: d, getOsdSettings, getActiveProfileName,
    getCurrentMidiPreference, setInteractionBusy } = services;

  const viewState = {
    pendingDeleteName: null,
  };
  const lifetime = createUiLifetime();
  let uiBound = false;
  const targetState = createProfileTargetState(services);

  function normalizeProfileName(name) {
    return String(name || "").trim();
  }

  function buildImportedProfileName(baseName, existingNamesSet) {
    const cleanBase = normalizeProfileName(baseName) || "Imported Profile";
    const firstCandidate = `${cleanBase} (Imported)`;
    if (!existingNamesSet.has(firstCandidate)) {
      return firstCandidate;
    }
    for (let i = 2; i < 1000; i++) {
      const candidate = cleanBase + " (Imported " + i + ")";
      if (!existingNamesSet.has(candidate)) return candidate;
    }
    return `${cleanBase} (Imported ${Date.now()})`;
  }

  function emptyProfile(name, midiPreference) {
    return {
      name,
      bindings: [],
      osd_settings: toPersistedOsdSettings(getOsdSettings() || DEFAULT_OSD_SETTINGS),
      plugin_settings: {},
      midi_device_preference: buildPersistedMidiPreference(midiPreference),
      midi_device_preference_set: true,
    };
  }

  async function listProfilesWithDefault() {
    const profiles = await invoke("list_profiles");
    if (profiles.some((profile) => profile.name === "Default")) return profiles;
    try {
      await invoke("save_profile", {
        profile: emptyProfile("Default", getCurrentMidiPreference()),
        activate: false,
        createOnly: true,
      });
    } catch (error) {
      // A second caller may have created Default while this request was in flight.
      const current = await invoke("list_profiles");
      if (current.some((profile) => profile.name === "Default")) return current;
      throw error;
    }
    return invoke("list_profiles");
  }

  function setProfileSelection(name) {
    if (!d.profileCurrent) return;
    d.profileCurrent.textContent = name ? String(name) : t("profiles.selectProfile");
  }

  function currentProfileSelection() {
    return getActiveProfileName() || localStorage.getItem("activeProfileName") || "Default";
  }

  function updateProfileMenuSelection(name) {
    if (!d.profileList) return;
    const selectedName = normalizeProfileName(name) || "Default";
    d.profileList.querySelectorAll(".dropdown-item:not(.create)").forEach((item) => {
      const profileName = item.dataset.profileName || item.querySelector("button")?.textContent || "";
      item.classList.toggle("selected", normalizeProfileName(profileName) === selectedName);
    });
  }

  function closeProfileDropdown() {
    d.profileList?.classList.add("hidden");
    d.profileDropdown?.classList.remove("open");
    d.profileToggle?.setAttribute("aria-expanded", "false");
    viewState.pendingDeleteName = null;
  }

  function bindUi() {
    if (uiBound) return;
    uiBound = true;
    lifetime.listen(d.profileToggle, "click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (d.profileList) {
        const opening = d.profileList.classList.contains("hidden");
        if (opening) {
          await refreshProfiles(currentProfileSelection());
        } else {
          updateProfileMenuSelection(currentProfileSelection());
        }
        closeAllDropdowns({ except: opening ? d.profileDropdown : null });
        d.profileList.classList.toggle("hidden", !opening);
        if (d.profileDropdown) {
          d.profileDropdown.classList.toggle("open", opening);
        }
        d.profileToggle.setAttribute("aria-expanded", String(opening));
      }
    });

    lifetime.listen(document, "click", (event) => {
      if (!d.profileDropdown) return;
      if (!d.profileDropdown.contains(event.target)) {
        closeProfileDropdown();
      }
    });

    lifetime.listen(window, "midimaster:locale-changed", () => {
      // Startup and each open already refresh the menu. Avoid racing the
      // initial profile load (and creating Default twice) during translation.
      if (!d.profileList || d.profileList.classList.contains("hidden")) return;
      refreshProfiles(currentProfileSelection()).catch(() => {});
    });
  }

  const profile = {
    ...services, t, d, viewState, targetState, emptyProfile, normalizeProfileName,
    listProfilesWithDefault, closeProfileDropdown, setProfileSelection,
  };
  const persistence = createPersistence({
    ...services, setMidiReconciliationBusy: (busy) => setInteractionBusy("midi", busy),
  });
  const loading = createProfileLoading({
    ...profile, ...persistence,
    setProfileLoadingBusy: (busy) => setInteractionBusy("profile", busy),
    refreshProfiles: (...args) => refreshProfiles(...args),
  });
  const { refreshProfiles } = createProfileMenu({
    ...profile, ...loading, updateProfileMenuSelection,
    exportProfileByName: (...args) => transfers.exportProfileByName(...args),
    importProfileFromFile: (...args) => transfers.importProfileFromFile(...args),
  });
  const transfers = createImportExport({
    ...profile, ...persistence, buildImportedProfileName, loadProfileByName: loading.loadProfileByName,
  });

  return {
    dispose: async () => {
      lifetime.dispose();
      await loading.flushTransitions();
      await persistence.flushProfileSave();
      await targetState.dispose();
    },
    bindUi,
    refreshProfiles,
    loadProfileByName: loading.loadProfileByName,
    deleteProfileByName: loading.deleteProfileByName,
    setProfileSelection,
    closeProfileDropdown,
    ...persistence,
    ...transfers,
  };
}
