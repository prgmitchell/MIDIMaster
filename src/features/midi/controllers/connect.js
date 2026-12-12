import { createMidiLearnSession } from "../learn_session.js";
import { normalizeMidiPreference } from "../device_preferences.js";
import { routesFromResolvedPreferences } from "../route_policy.js";

/** connect workflow. */
export function createConnect({
  LEARN_POLL_MS,
  addBindingFromLearn,
  applyRoutes,
  closeLearnPanel,
  closeRoutesPopover,
  connection,
  elements,
  discardRouteDrafts,
  discovery,
  enumerateMidiDevices,
  getSavedMidiDeviceIds,
  invoke,
  learning,
  openLearnPanel,
  renderRouteStatus,
  resolveDesiredRouteSet,
  routeView,
  routesEquivalent,
  setConnectedRoutes,
  startAutoRefresh,
  stopAutoRefresh,
  t,
  unresolvedRouteStatus,
}) {
  async function refreshMidiDevices(options = {}) {
    try {
      const snapshot =
        options.snapshot && typeof options.snapshot === "object"
          ? options.snapshot
          : await enumerateMidiDevices({
              force: Boolean(options.force),
              reason: options.reason || "refresh",
            });
      const inputs = Array.isArray(snapshot.inputs) ? snapshot.inputs : [];
      const outputs = Array.isArray(snapshot.outputs) ? snapshot.outputs : [];
      const pref = normalizeMidiPreference(connection.currentProfilePreference);
      const empty = !inputs.length && !outputs.length;
      const disconnected = !connection.connectedInputId && !connection.connectedOutputId;
      if (elements.midiStatus && (empty || disconnected)) {
        elements.midiStatus.textContent = empty
          ? t("midi.searchingDevices")
          : t("midi.foundDevices", { inputs: inputs.length, outputs: outputs.length });
      }
      renderRouteStatus();
      if (empty || (disconnected && pref.inputDeviceId && pref.outputDeviceId)) {
        startAutoRefresh(refreshMidiDevices);
      } else {
        stopAutoRefresh();
      }
      return { inputs, outputs };
    } catch (error) {
      if (elements.midiStatus) {
        elements.midiStatus.textContent = t("midi.error", { message: error });
      }
      renderRouteStatus();
      startAutoRefresh(refreshMidiDevices);
      return { inputs: [], outputs: [] };
    }
  }

  function startLearnBinding() {
    if (discovery.disposed || learning.session?.active) return;
    openLearnPanel(t("bindings.learnMessage"));
    const session = createMidiLearnSession({
      invoke,
      intervalMs: LEARN_POLL_MS,
      onLearned: async learned => {
        if (learning.session !== session) return;
        learning.session = null;
        if (typeof addBindingFromLearn === "function") await addBindingFromLearn(learned);
      },
      onError: error => {
        if (learning.session === session) {
          learning.session = null;
          closeLearnPanel();
        }
        console.error("MIDI learning failed", error);
      },
    });
    learning.session = session;
  }

  async function loadMidiDevicesWithRetry() {
    const maxAttempts = 4;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const devices = await refreshMidiDevices({ force: true, reason: `startup_attempt_${attempt + 1}` });
      if (devices.inputs.length > 0 && devices.outputs.length > 0) {
        return devices;
      }
      await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
    }
    startAutoRefresh(refreshMidiDevices);
    return { inputs: [], outputs: [] };
  }

  async function autoSelectStartupDevice({ inputs, outputs }) {
    const input = inputs.length === 1 ? inputs[0] : null;
    const hardwareOutputs = outputs.filter(
      (device) => !String(device.name || "").toLowerCase().includes("microsoft gs wavetable"),
    );
    const output = input && (hardwareOutputs.find((device) => device.name === input.name)
      || hardwareOutputs[0]);
    if (!output) {
      connection.waitingForStartupDevice = inputs.length <= 1;
      if (elements.midiStatus) elements.midiStatus.textContent = t("bindings.selectDevicesSentence");
      renderRouteStatus();
      return { connected: false, reason: "missing_saved" };
    }

    connection.waitingForStartupDevice = false;
    const preference = connection.currentProfilePreference;
    try {
      const result = await applyRoutes([{
        inputDeviceId: input.id,
        outputDeviceId: output.id,
        inputDeviceName: input.name || "",
        outputDeviceName: output.name || "",
        enabled: true,
      }], { source: "auto", auto: true, fromProfile: false });
      if (!result.connected && connection.currentProfilePreference === preference) {
        connection.waitingForStartupDevice = true;
      }
      if (result.connected && elements.midiStatus) elements.midiStatus.textContent = t("midi.autoConnected");
      return { ...result, autoSelected: result.connected };
    } catch (error) {
      if (connection.currentProfilePreference === preference) connection.waitingForStartupDevice = true;
      if (elements.midiStatus) elements.midiStatus.textContent = t("midi.connectFailed", { message: error });
      renderRouteStatus();
      return { connected: false, reason: "auto_select_connect_failed" };
    }
  }

  async function attemptAutoConnect(deviceData) {
    const saved = getSavedMidiDeviceIds?.() || {};
    connection.currentProfilePreference = normalizeMidiPreference({
      inputDeviceId: saved.inputId || "",
      outputDeviceId: saved.outputId || "",
      inputDeviceName: saved.inputName || "",
      outputDeviceName: saved.outputName || "",
      routes: saved.routes || [],
    });

    const inputs = Array.isArray(deviceData?.inputs) ? deviceData.inputs : [];
    const outputs = Array.isArray(deviceData?.outputs) ? deviceData.outputs : [];
    const savedRoutes = connection.currentProfilePreference.routes;

    if (savedRoutes.length === 0) {
      return autoSelectStartupDevice({ inputs, outputs });
    }

    let resolved = resolveDesiredRouteSet({ inputs, outputs }, connection.currentProfilePreference, "startup");
    if (!resolved.available) {
      const refreshed = await refreshMidiDevices();
      resolved = resolveDesiredRouteSet(refreshed, connection.currentProfilePreference, "startup_retry");
    }
    return connectResolvedRoutes(resolved, "auto");
  }

  async function connectResolvedRoutes(resolved, source) {
    const profile = source === "profile";
    const partial = resolved.routes.some(
      (route) => route.preference.enabled !== false && (!route.inputMatch || !route.outputMatch),
    );
    const options = { source, auto: true };
    if (profile) options.fromProfile = true;
    if (partial) {
      options.allowPartialUnavailable = true;
      options.partialUnavailableStatus = unresolvedRouteStatus(resolved, profile ? undefined : "midi.savedUnavailable");
      if (elements.midiStatus) elements.midiStatus.textContent = options.partialUnavailableStatus;
    }

    try {
      const routes = routesFromResolvedPreferences(resolved);
      const result = await applyRoutes(routes, options);
      if (!partial) return profile ? { ...result, handled: true } : result;
      const connected = Boolean(result?.connected);
      if (profile) return { handled: true, connected, partial, reason: "missing" };
      return { connected, partial, reason: connected ? "saved_missing_partial" : "saved_missing" };
    } catch (error) {
      if (!profile && !partial) setConnectedRoutes([]);
      if (elements.midiStatus) elements.midiStatus.textContent = t("midi.connectFailed", { message: error });
      renderRouteStatus();
      if (profile) return { handled: true, connected: false, reason: "connect_failed" };
      return partial ? { connected: false, reason: "saved_missing_connect_failed" } : { connected: false };
    }
  }

  async function syncToProfileDevice(profilePreference) {
    connection.waitingForStartupDevice = false;
    const pref = normalizeMidiPreference(profilePreference);
    discardRouteDrafts();
    if (routeView.routesPopoverEl && !routeView.routesPopoverEl.classList.contains("hidden")) {
      closeRoutesPopover({ discard: false });
    }
    connection.currentProfilePreference = pref;
    if (pref.routes.length === 0) {
      if (pref.configured) {
        await applyRoutes([], { source: "profile", fromProfile: true });
        return { handled: true, connected: false, reason: "no_profile_routes" };
      }
      return { handled: false, connected: false };
    }

    if (
      routesEquivalent(
        pref.routes.filter((route) => route.enabled !== false),
        connection.connectedRoutes,
      )
    ) {
      renderRouteStatus();
      return { handled: true, connected: true, unchanged: true };
    }

    const devices = await refreshMidiDevices({ force: true, reason: "profile_sync" });
    let resolvedRoutes = resolveDesiredRouteSet(devices, pref, "profile_sync");

    if (!resolvedRoutes.available) {
      const refreshed = await refreshMidiDevices({ force: true, reason: "profile_sync_retry" });
      resolvedRoutes = resolveDesiredRouteSet(refreshed, pref, "profile_sync_retry");
    }

    return connectResolvedRoutes(resolvedRoutes, "profile");
  }

  return {
    refreshMidiDevices,
    startLearnBinding,
    loadMidiDevicesWithRetry,
    attemptAutoConnect,
    autoSelectStartupDevice,
    syncToProfileDevice,
  };
}
