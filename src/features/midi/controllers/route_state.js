import {
  normalizeMidiRoutes,
  normalizeMidiPreference,
} from "../device_preferences.js";
import { preserveUnavailableRouteDrafts as mergeUnavailableRouteDrafts } from "../route_policy.js";

/** route state workflow. */
export function createRouteState({
  connection,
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

  function unresolvedRouteStatus(resolved, fallbackKey = "midi.partialRetrying") {
    return routePolicy.unresolvedRouteStatus(resolved, t, fallbackKey);
  }

  return {
    setConnectedRoutes,
    getDesiredMidiPreference,
    currentRoutesForSave,
    desiredRoutes,
    preserveUnavailableRouteDrafts,
    resolveDesiredRouteSet: routePolicy.resolveDesiredRouteSet,
    unresolvedRouteStatus,
  };
}
