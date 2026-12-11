import { createMidiLearnSession } from "../learn_session.js";
import { normalizeMidiPreference } from "../device_preferences.js";
import { routesFromResolvedPreferences } from "../route_policy.js";

/** connect workflow. */
export function createConnect({
  LEARN_POLL_MS,
  addBindingFromLearn,
  applyRoutes,
  cancelLearnPanel,
  clearUnavailableDeviceSelections,
  closeLearnPanel,
  closeRoutesPopover,
  connection,
  elements,
  desiredRoutes,
  discardRouteDrafts,
  discovery,
  ensureUnavailableRouteOptions,
  enumerateMidiDevices,
  getSavedMidiDeviceIds,
  invoke,
  learning,
  onDisconnected,
  onProfileDeviceSelected,
  openLearnPanel,
  renderDeviceDropdowns,
  resolveDesiredRouteSet,
  routeView,
  routesEquivalent,
  setConnectedRoutes,
  showMain,
  startAutoRefresh,
  startWithResolvedDevice,
  stopAutoRefresh,
  stopSessionRefresh,
  t,
  unresolvedRouteStatus,
}) {
  function populateSelect(select, placeholder, devices) {
    if (!select) return;
    select.replaceChildren();
    for (const { id, name } of [{ id: "", name: placeholder }, ...devices]) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = name;
      select.appendChild(option);
    }
  }

  function selectDevices(inputId, outputId) {
    if (elements.midiSelect && inputId != null) elements.midiSelect.value = inputId;
    if (elements.midiOutputSelect && outputId != null) elements.midiOutputSelect.value = outputId;
  }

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
      const inputId = empty ? pref.inputDeviceId
        : elements.midiSelect?.value || pref.inputDeviceId || connection.connectedInputId;
      const outputId = empty ? pref.outputDeviceId
        : elements.midiOutputSelect?.value || pref.outputDeviceId || connection.connectedOutputId;

      populateSelect(elements.midiSelect, t("midi.selectInputDevice"), inputs);
      populateSelect(elements.midiOutputSelect, t("midi.selectOutputDevice"), outputs);
      ensureUnavailableRouteOptions(inputs, outputs);
      selectDevices(inputId || null, outputId || null);

      const disconnected = !connection.connectedInputId && !connection.connectedOutputId;
      if (elements.midiStatus && (empty || disconnected)) {
        elements.midiStatus.textContent = empty
          ? t("midi.searchingDevices")
          : t("midi.foundDevices", { inputs: inputs.length, outputs: outputs.length });
      }
      renderDeviceDropdowns();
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
      renderDeviceDropdowns();
      startAutoRefresh(refreshMidiDevices);
      return { inputs: [], outputs: [] };
    }
  }

  async function connectSelected() {
    const inputId = elements.midiSelect ? elements.midiSelect.value : "";
    const outputId = elements.midiOutputSelect ? elements.midiOutputSelect.value : "";
    if (!inputId || !outputId) {
      if (elements.midiStatus) {
        elements.midiStatus.textContent = t("bindings.selectBothDevices");
      }
      renderDeviceDropdowns();
      return;
    }
    const inputs = discovery.lastDeviceSnapshot.inputs || [];
    const outputs = discovery.lastDeviceSnapshot.outputs || [];
    const input = inputs.find((device) => device.id === inputId);
    const output = outputs.find((device) => device.id === outputId);
    const routes = desiredRoutes();
    routes[0] = {
      ...routes[0],
      inputDeviceId: inputId,
      outputDeviceId: outputId,
      inputDeviceName: input?.name || connection.connectedInputName || inputId,
      outputDeviceName: output?.name || connection.connectedOutputName || outputId,
      enabled: true,
    };
    await applyRoutes(routes, { source: "manual" });
  }

  async function disconnect() {
    connection.waitingForStartupDevice = false;
    stopSessionRefresh();
    stopAutoRefresh();
    cancelLearnPanel();
    const displayInputName = connection.connectedInputName;
    const displayOutputName = connection.connectedOutputName;
    await invoke("stop_midi_device").catch(() => {});
    setConnectedRoutes([]);
    if (typeof showMain === "function") {
      showMain(displayInputName, displayOutputName, { connected: false });
    }
    // User intentionally entered manual selection flow; do not auto-reconnect
    // to the profile's preferred device until they explicitly connect or a profile sync occurs.
    connection.suspendProfileAutoReconnect = true;
    connection.currentProfilePreference = normalizeMidiPreference({ routes: [], configured: true });
    discardRouteDrafts();
    if (typeof onProfileDeviceSelected === "function") {
      await onProfileDeviceSelected(connection.currentProfilePreference);
    }
    if (elements.midiStatus) elements.midiStatus.textContent = t("midi.notConnected");
    await refreshMidiDevices();
    if (typeof onDisconnected === "function") {
      onDisconnected();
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
      renderDeviceDropdowns();
      return { connected: false, reason: "missing_saved" };
    }

    connection.waitingForStartupDevice = false;
    const preference = connection.currentProfilePreference;
    try {
      const result = await startWithResolvedDevice(input, output, { auto: true });
      if (!result.connected && connection.currentProfilePreference === preference) {
        connection.waitingForStartupDevice = true;
      }
      if (result.connected && elements.midiStatus) elements.midiStatus.textContent = t("midi.autoConnected");
      return { ...result, autoSelected: result.connected };
    } catch (error) {
      if (connection.currentProfilePreference === preference) connection.waitingForStartupDevice = true;
      if (elements.midiStatus) elements.midiStatus.textContent = t("midi.connectFailed", { message: error });
      renderDeviceDropdowns();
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

  // Only startup preselects devices and clears the connection if a complete route set fails.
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
      if (!partial && !profile) {
        const first = routes.find((route) => route.enabled !== false) || routes[0] || {};
        selectDevices(first.inputDeviceId || "", first.outputDeviceId || "");
      }
      const result = await applyRoutes(routes, options);
      if (!partial) return profile ? { ...result, handled: true } : result;
      const connected = Boolean(result?.connected);
      if (profile) return { handled: true, connected, partial, reason: "missing" };
      return { connected, partial, reason: connected ? "saved_missing_partial" : "saved_missing" };
    } catch (error) {
      if (!profile && !partial) setConnectedRoutes([]);
      if (elements.midiStatus) elements.midiStatus.textContent = t("midi.connectFailed", { message: error });
      renderDeviceDropdowns();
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
    connection.suspendProfileAutoReconnect = false;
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
      // Profile switch can leave the visible dropdown on a previously selected
      // unavailable device even when the active connection already matches this profile.
      // Force UI selection back to the profile's connected pair.
      selectDevices(pref.inputDeviceId, pref.outputDeviceId);
      clearUnavailableDeviceSelections();
      renderDeviceDropdowns();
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
    connectSelected,
    disconnect,
    startLearnBinding,
    loadMidiDevicesWithRetry,
    attemptAutoConnect,
    autoSelectStartupDevice,
    syncToProfileDevice,
  };
}
