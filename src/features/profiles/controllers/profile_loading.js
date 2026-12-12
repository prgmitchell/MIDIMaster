import { normalizeBinding } from "../../../core/binding_model.js";
import {
  normalizeMidiPreference as toClientMidiDevicePreference,
} from "../../../core/midi_preferences.js";
import { fromOsdSettings, DEFAULT_OSD_SETTINGS } from "../../../core/osd_settings.js";
import { createProfileWriteQueue } from "../write_queue.js";

/** profile loading workflow. */
export function createProfileLoading({
  applyOsdSettings,
  bindingFallbackName,
  emptyProfile,
  listProfilesWithDefault,
  closeProfileDropdown,
  flushProfileSave,
  getActiveProfileName,
  getPluginHost,
  invoke,
  normalizeProfileName,
  onProfileLoaded,
  refreshProfiles,
  renderBindings,
  setActiveProfileMidiPreference,
  setActiveProfileName,
  setBindings,
  setOsdSettings,
  setProfilePluginSettings,
  setProfileSelection,
  startPluginHostIfNeeded,
  targetState,
  showAlert,
  t,
  setProfileLoadingBusy = () => {},
}) {
  // A transition flushes the current profile's writes and may enqueue new ones
  // during MIDI reconciliation. It needs its own queue to avoid waiting on itself.
  const transitions = createProfileWriteQueue();
  let pendingOperations = 0;
  const enqueue = (operation) => async (...args) => {
    if (++pendingOperations === 1) setProfileLoadingBusy(true);
    try {
      return await transitions.run(() => operation(...args));
    } finally {
      if (--pendingOperations === 0) setProfileLoadingBusy(false);
    }
  };
  async function loadProfileByName(name, options = {}) {
    const {
      applyOsd = true,
      persistActiveProfile = true,
      render = true,
      startPlugins = true,
      syncMidi = true,
      importedProfile,
      fromMidi = false,
    } = options && typeof options === "object" ? options : {};
    const n = normalizeProfileName(name);
    // Evaluate after earlier switches finish. A quick A → B → A must return to A.
    if (!n || (fromMidi && n === getActiveProfileName())) return;
    await flushProfileSave();
    // The target state controller captures the checkpoint, so load_profile must skip it.
    await targetState.beforeSwitch();
    let profile;
    try {
      if (importedProfile) await invoke("save_profile", { profile: importedProfile, activate: false });
      profile = await invoke("load_profile", { name: n, captureCurrent: false });
    } catch (error) {
      targetState.resume();
      throw error;
    }

    setActiveProfileName(profile.name);
    try {
      localStorage.setItem("activeProfileName", profile.name);
    } catch {}
    if (persistActiveProfile) {
      await invoke("set_active_profile_preference", { profileName: profile.name }).catch(() => {});
    }

    const pluginSettings = profile.plugin_settings && typeof profile.plugin_settings === "object"
      ? profile.plugin_settings : {};
    setProfilePluginSettings(pluginSettings);
    const midiPref = toClientMidiDevicePreference({
      ...(profile.midi_device_preference || {}),
      midi_device_preference_set: profile.midi_device_preference_set,
    });
    setActiveProfileMidiPreference(midiPref);
    setBindings((profile.bindings || []).map((binding, index) => {
      const normalized = normalizeBinding(binding);
      normalized.name = normalized.name?.trim() || bindingFallbackName(normalized, index);
      return normalized;
    }));

    try {
      getPluginHost()?.setProfileState({ name: profile.name, plugin_settings: pluginSettings });
    } catch {}
    if (startPlugins) await startPluginHostIfNeeded().catch(() => {});
    await targetState.loaded(profile);

    if (profile.osd_settings) {
      const nextOsd = fromOsdSettings(profile.osd_settings, {
        ...DEFAULT_OSD_SETTINGS,
        enabled: false,
      });
      setOsdSettings(nextOsd);
      if (applyOsd) await applyOsdSettings(nextOsd);
    }

    if (render) renderBindings();
    setProfileSelection(profile.name);
    if (syncMidi) {
      await onProfileLoaded({
        name: profile.name,
        midiDevicePreference: midiPref,
        midiDevicePreferenceSet: Boolean(profile.midi_device_preference_set || midiPref.configured),
      });
    }
    if (fromMidi || importedProfile) await refreshProfiles(profile.name);
    return profile;
  }

  async function deleteProfileByName(name) {
    const n = normalizeProfileName(name);
    if (!n || n === "Default") return;
    await flushProfileSave();
    await invoke("delete_profile", { name: n });

    if (n === getActiveProfileName()) {
      const profiles = await listProfilesWithDefault();
      const fallback = profiles.find((profile) => profile.name === "Default") || profiles[0];
      await loadProfileByName(fallback?.name || "Default");
    }
    await refreshProfiles(getActiveProfileName() || "Default");
  }

  async function createProfileByName(rawName) {
    const name = normalizeProfileName(rawName);
    if (!name) return;
    await flushProfileSave();
    const profiles = await invoke("list_profiles");
    if (profiles.some((profile) => profile.name === name)) {
      await showAlert?.(t("profiles.alreadyExistsTitle"), t("profiles.alreadyExistsMessage", { name }));
      return false;
    }
    await invoke("save_profile", {
      activate: false,
      createOnly: true,
      profile: emptyProfile(name, { routes: [] }),
    });
    await loadProfileByName(name);
    await refreshProfiles(name);
    closeProfileDropdown();
    return true;
  }

  return {
    loadProfileByName: enqueue(loadProfileByName),
    deleteProfileByName: enqueue(deleteProfileByName),
    createProfileByName: enqueue(createProfileByName),
    flushTransitions: transitions.flush,
  };
}
