import { applyAppearanceToDocument } from "../appearance.js";
import { normalizeMidiRoutes } from "../../core/midi_preferences.js";

/** client preferences workflow. */
export function createClientPreferences({
  clientPreferences,
  invoke,
  midiInputNameStorageKey,
  midiInputStorageKey,
  midiOutputNameStorageKey,
  midiOutputStorageKey,
  profileState,
  settingsStore,
  stripDeviceStateSuffix,
}) {
  // Keep the same precedence and read order for legacy local and persisted MIDI preferences.
  const midiFields = [
    { name: "inputId", storage: midiInputStorageKey, field: "persistedMidiInputId",
      snake: "midi_input_device_id", camel: "midiInputDeviceId" },
    { name: "outputId", storage: midiOutputStorageKey, field: "persistedMidiOutputId",
      snake: "midi_output_device_id", camel: "midiOutputDeviceId" },
    { name: "inputName", storage: midiInputNameStorageKey, field: "persistedMidiInputName",
      snake: "midi_input_device_name", camel: "midiInputDeviceName" },
    { name: "outputName", storage: midiOutputNameStorageKey, field: "persistedMidiOutputName",
      snake: "midi_output_device_name", camel: "midiOutputDeviceName" },
  ];

  function getSavedMidiDeviceIds() {
    const local = {};
    try {
      for (const { name, storage } of midiFields) local[name] = localStorage.getItem(storage);
    } catch {
      // Fall back to the persisted settings if local storage is unavailable.
    }
    const saved = {};
    for (const { name, field } of midiFields) {
      saved[name] = local[name] || clientPreferences[field] || "";
    }
    return { ...saved, routes: clientPreferences.persistedMidiRoutes || [] };
  }

  function midiDeviceLabelForBindingDevice(deviceId) {
    const normalizedId = String(deviceId || "").trim();
    if (!normalizedId) return "";

    const routes = [
      ...(Array.isArray(profileState.midiPreference?.routes) ? profileState.midiPreference.routes : []),
      ...(Array.isArray(clientPreferences.persistedMidiRoutes) ? clientPreferences.persistedMidiRoutes : []),
    ];
    const legacyRoutes = [
      {
        inputDeviceId: profileState.midiPreference?.inputDeviceId,
        inputDeviceName: profileState.midiPreference?.inputDeviceName,
        outputDeviceId: profileState.midiPreference?.outputDeviceId,
        outputDeviceName: profileState.midiPreference?.outputDeviceName,
      },
      {
        inputDeviceId: clientPreferences.persistedMidiInputId,
        inputDeviceName: clientPreferences.persistedMidiInputName,
        outputDeviceId: clientPreferences.persistedMidiOutputId,
        outputDeviceName: clientPreferences.persistedMidiOutputName,
      },
    ];

    const allRoutes = [...routes, ...legacyRoutes];
    for (const kind of ["input", "output"]) {
      const route = allRoutes.find((entry) =>
        String(entry?.[kind + "DeviceId"] || entry?.[kind + "_device_id"] || "").trim() === normalizedId,
      );
      if (route) {
        const label = route[kind + "DeviceName"] || route[kind + "_device_name"] || normalizedId;
        return stripDeviceStateSuffix(label) || normalizedId;
      }
    }
    return normalizedId;
  }

  async function hydrateClientPreferences(loadedSettings = null) {
    try {
      const settings = loadedSettings || (await invoke("get_app_settings"));
      if (!settings || typeof settings !== "object") {
        return;
      }

      const hydratedSettings = settingsStore.hydrate(settings);
      applyAppearanceToDocument(hydratedSettings.appearance, { matchMediaSource: window });

      for (const { field, snake, camel } of midiFields) {
        clientPreferences[field] = (settings[snake] ?? settings[camel]) || "";
      }
      clientPreferences.persistedMidiRoutes = normalizeMidiRoutes(settings);
      const savedActiveProfileName = settings.active_profile_name ?? settings.activeProfileName ?? "";
      clientPreferences.persistedActiveProfileName = String(savedActiveProfileName || "").trim();

      try {
        for (const { storage, field } of midiFields) {
          if (clientPreferences[field] && !localStorage.getItem(storage)) {
            localStorage.setItem(storage, clientPreferences[field]);
          }
        }
        if (clientPreferences.persistedActiveProfileName) {
          localStorage.setItem("activeProfileName", clientPreferences.persistedActiveProfileName);
        }
      } catch {
        // ignore storage failures
      }
    } catch {
      // ignore preference hydration failures
    }
  }

  return {
    getSavedMidiDeviceIds,
    midiDeviceLabelForBindingDevice,
    hydrateClientPreferences,
  };
}
