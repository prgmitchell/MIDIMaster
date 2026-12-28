const DEFAULT_DEVICE_REFRESH_INTERVAL_MS = 15000;
const ACTIVE_VOLUME_REFRESH_DEFER_MS = 350;

function normalizedNumber(value) {
  const next = Number(value);
  return Number.isFinite(next) ? next.toFixed(4) : "";
}

function booleanPart(value) {
  return value ? "1" : "0";
}

function compactPart(value) {
  return String(value ?? "");
}

function listSignature(list, itemSignature) {
  if (!Array.isArray(list)) return "";
  return list.map(itemSignature).join("\n");
}

function sessionStructureSignature(session) {
  if (!session || typeof session !== "object") return compactPart(session);
  return [
    compactPart(session.id),
    compactPart(session.display_name),
    compactPart(session.application_key),
    compactPart(session.process_name),
    compactPart(session.process_path),
    booleanPart(session.is_master),
  ].join("|");
}

function sessionValueSignature(session) {
  if (!session || typeof session !== "object") return compactPart(session);
  return [
    sessionStructureSignature(session),
    normalizedNumber(session.volume),
    booleanPart(session.is_muted),
  ].join("|");
}

function deviceStructureSignature(device) {
  if (!device || typeof device !== "object") return compactPart(device);
  return [
    compactPart(device.id),
    compactPart(device.display_name),
    booleanPart(device.is_default),
  ].join("|");
}

function deviceValueSignature(device) {
  if (!device || typeof device !== "object") return compactPart(device);
  return [
    deviceStructureSignature(device),
    normalizedNumber(device.volume),
    booleanPart(device.is_muted),
  ].join("|");
}

function listValuesEqual(list1, list2, itemSignature) {
  return listSignature(list1, itemSignature) === listSignature(list2, itemSignature);
}

export function createSessionRefresher({
  invoke,
  getState,
  setState,
  actions,
  getLastVolumeUpdateAt = () => 0,
  deviceRefreshIntervalMs = DEFAULT_DEVICE_REFRESH_INTERVAL_MS,
} = {}) {
  let refreshInFlight = null;
  let lastDeviceRefreshAt = 0;

  function volumeInputIsActive() {
    const lastUpdate = Number(getLastVolumeUpdateAt?.() || 0);
    return lastUpdate > 0 && Date.now() - lastUpdate < ACTIVE_VOLUME_REFRESH_DEFER_MS;
  }

  async function refreshSessionsInternal(options = {}) {
    const force = Boolean(options.force);
    if (!force && volumeInputIsActive()) {
      return { deferred: true };
    }

    const changes = {
      deferred: false,
      sessionsChanged: false,
      sessionsStructureChanged: false,
      focusedSessionChanged: false,
      devicesChanged: false,
      devicesStructureChanged: false,
    };

    async function refreshList(field, command, label, isDevice = false) {
      const previous = getState()[field];
      try {
        const next = await invoke(command);
        const values = isDevice ? deviceValueSignature : sessionValueSignature;
        if (listValuesEqual(next, previous, values)) return;
        const structure = isDevice ? deviceStructureSignature : sessionStructureSignature;
        if (!listValuesEqual(next, previous, structure)) {
          changes[isDevice ? "devicesStructureChanged" : "sessionsStructureChanged"] = true;
        }
        setState({ [field]: next });
        changes[isDevice ? "devicesChanged" : "sessionsChanged"] = true;
      } catch (error) {
        console.warn("Failed to refresh " + label + ", keeping previous state:", error);
      }
    }

    await refreshList("sessions", "list_sessions", "sessions");
    const stateAfterSessions = getState();
    try {
      const nextFocusedSession = await invoke("focused_session");
      if (sessionValueSignature(nextFocusedSession) !== sessionValueSignature(stateAfterSessions.focusedSession ?? null)) {
        setState({ focusedSession: nextFocusedSession ?? null });
        changes.focusedSessionChanged = true;
      }
    } catch (error) {
      console.warn("Failed to refresh focused session, keeping previous state:", error);
    }

    const now = Date.now();
    const shouldRefreshDevices = force
      || options.includeDevices === true
      || now - lastDeviceRefreshAt >= deviceRefreshIntervalMs;

    if (shouldRefreshDevices) {
      lastDeviceRefreshAt = now;
      await refreshList("playbackDevices", "list_playback_devices", "playback devices", true);
      await refreshList("recordingDevices", "list_recording_devices", "recording devices", true);
    }

    const { sessionsChanged, devicesChanged, focusedSessionChanged } = changes;
    if (sessionsChanged || devicesChanged || focusedSessionChanged) {
      if (actions.isBindingInteractionActive()) {
        if (focusedSessionChanged) actions.updateBindingTargetDisplays?.();
      } else if (changes.sessionsStructureChanged || changes.devicesStructureChanged) {
        actions.renderBindings();
      } else {
        actions.updateBindingValues();
      }
    }

    return changes;
  }

  async function refreshSessions(options = {}) {
    if (refreshInFlight) {
      return refreshInFlight;
    }
    refreshInFlight = refreshSessionsInternal(options).finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  return {
    refreshSessions,
  };
}
