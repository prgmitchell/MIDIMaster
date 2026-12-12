import {
  normalizeMidiPreference,
  normalizeMidiRoutes,
  hasDuplicateInputRoute,
  availableMidiRoutes,
  buildPersistedMidiRoutes,
  orderMidiRoutesByPreference,
  midiRoutesEqual as routesEquivalent,
} from "../device_preferences.js";
import { routesFromResolvedPreferences } from "../route_policy.js";

/** connection workflow. */
export function createConnection({
  connection,
  elements,
  discovery,
  invoke,
  onConnected,
  reconcileMidiRoutes,
  onDisconnected,
  onProfileDeviceSelected,
  refreshSessions,
  renderRouteStatus,
  resolveDesiredRouteSet,
  routeWithResolvedNames,
  setConnectedRoutes,
  showMain,
  startSessionRefresh,
  stopSessionRefresh,
  t,
}) {
  async function getMidiConnectionHealth() {
    try {
      return await invoke("get_midi_connection_health");
    } catch {
      return null;
    }
  }

  async function getMidiRouteHealth() {
    try {
      const health = await invoke("get_midi_route_health");
      return Array.isArray(health) ? health : [];
    } catch {
      const fallback = await getMidiConnectionHealth();
      return fallback ? [fallback] : [];
    }
  }

  function routeHealthNeedsRecovery(health) {
    return Boolean(
      health?.connected === false ||
        health?.suspect ||
        health?.inputSuspect ||
        health?.inputNameMismatch ||
        health?.outputSuspect ||
        health?.outputNameMismatch,
    );
  }

  let applyTail = Promise.resolve();
  function applyRoutes(routes, options = {}) {
    if (options.source === "manual") connection.waitingForStartupDevice = false;
    const pending = applyTail.then(() => applyRoutesNow(routes, options));
    applyTail = pending.catch(() => {});
    return pending;
  }

  async function applyRoutesNow(routes, options = {}) {
    const rawRoutes = Array.isArray(routes) ? routes : [];
    for (let index = 0; index < rawRoutes.length; index += 1) {
      const route = rawRoutes[index];
      const inputDeviceId = route?.inputDeviceId || route?.input_device_id || "";
      if (hasDuplicateInputRoute(rawRoutes, inputDeviceId, index)) {
        if (elements.midiStatus) elements.midiStatus.textContent = t("midi.duplicateInputRoute");
        renderRouteStatus();
        return { connected: false, reason: "duplicate_input_route" };
      }
    }

    const requested = normalizeMidiRoutes({ routes });
    const normalized = routesFromResolvedPreferences(
      resolveDesiredRouteSet(
        discovery.lastDeviceSnapshot,
        { routes: requested, configured: true },
        options.source || "apply",
      ),
    );
    const enabledRoutes = normalized.filter((route) => route.enabled !== false);
    const previousConnectedRoutes = connection.connectedRoutes.slice();

    const availableRoutes = availableMidiRoutes(normalized, discovery.lastDeviceSnapshot);
    const hasUnavailableRoutes = availableRoutes.length < enabledRoutes.length;
    const routesToStart =
      hasUnavailableRoutes && options.allowPartialUnavailable ? availableRoutes : enabledRoutes;
    if (hasUnavailableRoutes && !options.allowPartialUnavailable) {
      if (elements.midiStatus) {
        elements.midiStatus.textContent = options.partialUnavailableStatus || t("midi.unavailablePair");
      }
      renderRouteStatus();
      return {
        connected: connection.connectedRoutes.length > 0,
        partial: Boolean(options.allowPartialUnavailable),
        reason: "unavailable_selection",
        routes: connection.connectedRoutes.slice(),
      };
    }

    // Recovery must reach the backend even when the saved device IDs are unchanged.
    // Keep force separate: the backend should preserve other healthy connections.
    if (!options.force && !options.recover && !options.fromProfile
        && routesEquivalent(routesToStart, connection.connectedRoutes)
        && routesEquivalent(normalized, connection.currentProfilePreference?.routes)) {
      if (hasUnavailableRoutes && elements.midiStatus) {
        elements.midiStatus.textContent = options.partialUnavailableStatus || t("midi.savedUnavailable");
      }
      renderRouteStatus();
      return {
        connected: routesToStart.length > 0 || connection.connectedRoutes.length > 0,
        unchanged: true,
        partial: hasUnavailableRoutes,
        routes: connection.connectedRoutes.slice(),
      };
    }

    if (elements.midiStatus) elements.midiStatus.textContent = t("midi.applyingChange");

    stopSessionRefresh();
    let applyResult = null;
    try {
      const args = {
        routes: buildPersistedMidiRoutes(routesToStart),
        desiredRoutes: buildPersistedMidiRoutes(normalized),
        force: Boolean(options.force),
      };
      applyResult = await reconcileMidiRoutes(args);
    } catch (error) {
      setConnectedRoutes(previousConnectedRoutes);
      renderRouteStatus();
      if (elements.midiStatus) elements.midiStatus.textContent = t("midi.connectFailed", { message: error });
      throw error;
    }

    const backendRoutes = normalizeMidiRoutes({
      routes: applyResult?.connectedRoutes || applyResult?.connected_routes || routesToStart,
    });
    setConnectedRoutes(orderMidiRoutesByPreference(backendRoutes.map(routeWithResolvedNames), normalized));
    const backendFailures = Array.isArray(applyResult?.failedRoutes)
      ? applyResult.failedRoutes
      : Array.isArray(applyResult?.failed_routes)
        ? applyResult.failed_routes
        : [];
    const incompleteBackendApply = applyResult?.complete === false || backendFailures.length > 0;
    if (applyResult?.profile) {
      connection.currentProfilePreference = normalizeMidiPreference({
        ...applyResult.profile.midi_device_preference,
        configured: applyResult.profile.midi_device_preference_set,
      });
    } else if (!incompleteBackendApply) {
      connection.currentProfilePreference = normalizeMidiPreference({ routes: normalized });
    }
    if ((hasUnavailableRoutes || incompleteBackendApply) && elements.midiStatus) {
      elements.midiStatus.textContent = options.partialUnavailableStatus || t("midi.partialRetrying");
    }

    if (typeof showMain === "function") {
      const count = connection.connectedRoutes.length;
      showMain(connection.connectedInputName, connection.connectedOutputName, {
        connected: count > 0,
        routeCount: count,
        routes: connection.connectedRoutes.slice(),
      });
    }
    if (typeof refreshSessions === "function") {
      await refreshSessions();
    }
    if (connection.connectedRoutes.length > 0) {
      startSessionRefresh(refreshSessions || (async () => {}), elements.mainScreen);
    } else if (typeof onDisconnected === "function") {
      onDisconnected();
    }
    if (connection.connectedRoutes.length > 0 && typeof onConnected === "function") {
      onConnected({
        inputId: connection.connectedInputId,
        outputId: connection.connectedOutputId,
        routes: connection.connectedRoutes.slice(),
        source: options.source || "manual",
        auto: Boolean(options.auto),
        fromProfile: Boolean(options.fromProfile),
      });
    }
    if (!applyResult?.profile && !incompleteBackendApply && typeof onProfileDeviceSelected === "function") {
      await onProfileDeviceSelected(connection.currentProfilePreference);
    }
    renderRouteStatus();

    return {
      connected: connection.connectedRoutes.length > 0,
      inputId: connection.connectedInputId,
      outputId: connection.connectedOutputId,
      inputName: connection.connectedInputName,
      outputName: connection.connectedOutputName,
      partial: hasUnavailableRoutes || incompleteBackendApply,
      routes: connection.connectedRoutes.slice(),
      failures: backendFailures,
    };
  }

  return {
    getMidiRouteHealth,
    routeHealthNeedsRecovery,
    routesEquivalent,
    applyRoutes,
  };
}
