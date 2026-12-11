import {
  normalizeMidiRoutes,
  normalizeMidiPreference,
  unavailableDeviceLabel,
} from "../device_preferences.js";
import { preserveUnavailableRouteDrafts as mergeUnavailableRouteDrafts } from "../route_policy.js";

/** route state workflow. */
export function createRouteState({
  connection,
  elements,
  findDeviceBySavedIdentity,
  renderDeviceDropdowns,
  routeEditor,
  routePolicy,
  t,
}) {
  function setConnectedRoutes(routes) {
    connection.connectedRoutes = normalizeMidiRoutes({ routes }).filter((route) => route.enabled !== false);
    const first = connection.connectedRoutes[0] || {};
    connection.connectedInputId = String(first.inputDeviceId || "");
    connection.connectedOutputId = String(first.outputDeviceId || "");
    connection.connectedInputName = String(first.inputDeviceName || "");
    connection.connectedOutputName = String(first.outputDeviceName || "");
  }

  function getDesiredMidiPreference() {
    return normalizeMidiPreference(connection.currentProfilePreference);
  }

  function currentRoutesForSave() {
    const profileRoutes = desiredRoutes();
    return routeEditor.current(profileRoutes.length ? profileRoutes : connection.connectedRoutes);
  }

  function desiredRoutes() {
    return getDesiredMidiPreference().routes;
  }

  function preserveUnavailableRouteDrafts(aliveRoutes, missingRoutes) {
    return mergeUnavailableRouteDrafts(
      aliveRoutes,
      missingRoutes,
      connection.currentProfilePreference,
      connection.connectedRoutes,
    );
  }

  function resolveDesiredRouteSet(snapshot, preference, context = "unknown") {
    return routePolicy.resolveDesiredRouteSet(snapshot, preference, context);
  }

  function unresolvedRouteStatus(resolved, fallbackKey = "midi.partialRetrying") {
    return routePolicy.unresolvedRouteStatus(resolved, t, fallbackKey);
  }

  function markSelectedPairUnavailable(inputId, outputId, inputName, outputName) {
    for (const [select, id, name, kind] of [
      [elements.midiSelect, inputId, inputName, "Input"],
      [elements.midiOutputSelect, outputId, outputName, "Output"],
    ]) {
      const value = String(id || "").trim();
      if (!select || !value) continue;
      ensureUnavailableOption(select, value, name, kind);
      select.value = value;
    }
    renderDeviceDropdowns();
  }

  function ensureUnavailableOption(select, id, name, kind) {
    if (!select || !id) return;
    let option = Array.from(select.options).find((item) => item.value === id);
    if (!option) {
      option = document.createElement("option");
      option.value = id;
      select.appendChild(option);
    }
    option.textContent = unavailableDeviceLabel(name, id, kind) || id;
    option.dataset.unavailable = "true";
  }

  function clearUnavailableDeviceSelections() {
    for (const select of [elements.midiSelect, elements.midiOutputSelect]) {
      if (!select) continue;
      const keep = String(select.value || "").trim();
      for (const option of Array.from(select.options)) {
        if (option.dataset.unavailable === "true" && option.value !== keep) option.remove();
      }
    }
  }

  function routesForUnavailableOptions() {
    const routes = [];
    const seen = new Set();
    [
      normalizeMidiPreference(connection.currentProfilePreference).routes,
      normalizeMidiRoutes({ routes: routeEditor.draft() || [] }),
      normalizeMidiRoutes({ routes: connection.connectedRoutes }),
    ].forEach((list) => {
      list.forEach((route) => {
        const key = `${route.inputDeviceId}\u0000${route.outputDeviceId}`;
        if (seen.has(key)) return;
        seen.add(key);
        routes.push(route);
      });
    });
    return routes;
  }

  function ensureUnavailableRouteOptions(inputDevices, outputDevices) {
    for (const route of routesForUnavailableOptions()) {
      const { inputDeviceId, inputDeviceName, outputDeviceId, outputDeviceName } = route;
      if (inputDeviceId && !findDeviceBySavedIdentity(inputDevices, inputDeviceId, inputDeviceName)) {
        ensureUnavailableOption(elements.midiSelect, inputDeviceId, inputDeviceName, "Input");
      }
      if (outputDeviceId && !findDeviceBySavedIdentity(outputDevices, outputDeviceId, outputDeviceName)) {
        ensureUnavailableOption(elements.midiOutputSelect, outputDeviceId, outputDeviceName, "Output");
      }
    }
  }

  return {
    setConnectedRoutes,
    getDesiredMidiPreference,
    currentRoutesForSave,
    desiredRoutes,
    preserveUnavailableRouteDrafts,
    resolveDesiredRouteSet,
    unresolvedRouteStatus,
    markSelectedPairUnavailable,
    clearUnavailableDeviceSelections,
    ensureUnavailableRouteOptions,
  };
}
