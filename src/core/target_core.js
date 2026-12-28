import { builtInTargetKey, targetDescriptor } from "./target_model.js";

function targetIcon(content) {
  return "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 18 18'><rect width='18' height='18' rx='4' fill='%232b2d42'/>" + content + "</svg>";
}

export const TARGET_ICONS = Object.freeze({
  masterIconData: targetIcon("<path d='M5 4h2v10H5zM11 4h2v10h-2z' fill='white'/>"),
  focusIconData: targetIcon("<circle cx='9' cy='9' r='5.5' stroke='white' stroke-width='2' fill='none'/><circle cx='9' cy='9' r='1.5' fill='white'/>"),
  mediaPlayPauseIconData: targetIcon("<path d='M4.5 4.2l4.4 4.8-4.4 4.8z' fill='white'/><rect x='10.5' y='4.3' width='1.8' height='9.4' rx='.4' fill='white'/><rect x='13.1' y='4.3' width='1.8' height='9.4' rx='.4' fill='white'/>"),
  mediaNextTrackIconData: targetIcon("<path d='M4 4l5 5-5 5zM9 4l5 5-5 5z' fill='white'/><rect x='14' y='4' width='1.5' height='10' fill='white'/>"),
  mediaPrevTrackIconData: targetIcon("<path d='M14 4L9 9l5 5zM9 4L4 9l5 5z' fill='white'/><rect x='2.5' y='4' width='1.5' height='10' fill='white'/>"),
  mediaStopIconData: targetIcon("<rect x='5' y='5' width='8' height='8' rx='1.2' fill='white'/>"),
});

export const SYSTEM_SOUNDS_ICON_DATA = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20' viewBox='0 0 20 20' fill='none'><rect x='1.5' y='1.5' width='17' height='17' rx='4' fill='%2317263d'/><path d='M4.4 8.1v3.8h2.7l3.5 3V5.1L7.1 8.1H4.4z' fill='%23d8e7ff'/><path d='M13.1 7.1a4.1 4.1 0 0 1 0 5.8M14.9 5.4a6.6 6.6 0 0 1 0 9.2' stroke='%238fd5ff' stroke-width='1.35' stroke-linecap='round'/><circle cx='15.4' cy='4.5' r='1.2' fill='%2386d6a7'/></svg>";

function stableStringify(value) {
  if (value == null) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  const parts = keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`);
  return `{${parts.join(",")}}`;
}

export function integrationTargetKey(integration) {
  if (!integration) return "";
  const id = integration.integration_id || "";
  const kind = integration.kind || "";
  const data = integration.data || {};

  // Exclude non-stable, display-only fields so keys persist across reconnects.
  // Do not strip *_name fields here: some integrations, including OBS, use
  // those as the actual stable identity for stored targets.
  const stableData = { ...data };
  for (const field of [
    "label", "icon_data", "iconData", "display_label", "displayLabel",
    "action_label", "action_value", "action_kind", "button_action", "osd_value_text",
  ]) delete stableData[field];
  return `${id}:${kind}:${stableStringify(stableData)}`;
}

function getIntegrationTarget(target) {
  if (!target || typeof target !== "object") return null;
  return target.Integration || target.integration || null;
}

function normalizeSessionKey(session) {
  const applicationKey = String(session?.application_key || session?.applicationKey || "").trim();
  if (applicationKey) {
    return applicationKey.toLowerCase();
  }
  const isGenericProcessName = (name) => /^(pid\s+\d+|msedgewebview2)$/i.test(name);
  if (session?.process_path) {
    const filename = session.process_path.split(/[\\/]/).pop() || "";
    const stem = filename.replace(/\.[^/.]+$/, "");
    if (stem && !isGenericProcessName(stem)) {
      return stem.toLowerCase();
    }
  }
  if (session?.process_name) {
    const processName = session.process_name.replace(/\.[^/.]+$/, "").trim();
    if (processName && !isGenericProcessName(processName)) {
      return processName.toLowerCase();
    }
  }
  const displayName = String(session?.display_name || "").trim();
  if (!displayName || isGenericProcessName(displayName)) {
    return "";
  }
  return displayName.toLowerCase();
}

function packageProductKey(value) {
  let raw = String(value || "").trim().toLowerCase();
  if (!raw) return "";
  raw = raw.replace(/^(package|aumid):/, "");
  raw = raw.split("!")[0];
  raw = raw.split("_")[0];
  const product = raw.split(".").filter(Boolean).pop() || "";
  return product;
}

// Refresh and OSD publish a fresh array for each session snapshot. Keep session
// order for labels/mute, and retain every match for multi-process volume.
const applicationIndexes = new WeakMap();
function applicationSessions(sessions, appName) {
  let index = applicationIndexes.get(sessions);
  if (!index) {
    index = new Map();
    for (const session of sessions) {
      const key = normalizeSessionKey(session);
      const display = String(session?.display_name || "").trim().toLowerCase();
      for (const name of new Set([key, packageProductKey(key), display])) {
        if (!name) continue;
        if (!index.has(name)) index.set(name, []);
        index.get(name).push(session);
      }
    }
    applicationIndexes.set(sessions, index);
  }
  return index.get(String(appName || "").trim().toLowerCase()) ?? [];
}

function isSystemSoundsName(value) {
  return String(value || "").trim().toLowerCase() === "system sounds";
}

export function iconDataForApplicationName(name) {
  return isSystemSoundsName(name) ? SYSTEM_SOUNDS_ICON_DATA : null;
}

export function iconDataForSession(session) {
  if (session?.icon_data) return session.icon_data;
  if (isSystemSoundsName(normalizeSessionKey(session)) || isSystemSoundsName(session?.display_name)) {
    return SYSTEM_SOUNDS_ICON_DATA;
  }
  return null;
}

function friendlyAppLabel(name) {
  const raw = String(name || "").trim();
  if (!raw) return "Application";
  const base = raw.split(/[\\/]/).pop().replace(/\.exe$/i, "");
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : raw;
}

function withUnavailableSuffix(label) {
  const raw = String(label || "").trim();
  if (!raw) return "Unavailable";
  return /\(\s*Unavailable\s*\)\s*$/i.test(raw) ? raw : `${raw} (Unavailable)`;
}

function itemIsMuted(item) {
  return Boolean(item?.is_muted ?? item?.muted ?? false);
}

const stringTargetLabels = new Map([
  ["CaptureControl", "Capture Controls"], ["Macro", "Macro"], ["Soundboard", "Soundboard"],
  ["Hotkey", "Hotkey"], ["OpenApplication", "Open Application"], ["AutoHotkeyScript", "AutoHotkey Script"],
]);

// Stored targets may wrap the payload or carry its fields beside an explicit type.
function targetPayload(target, type, alias) {
  const explicit = target.type || target.kind || target.target;
  return target[type] || target[alias] || (explicit === type ? target : null);
}

function addressId(payload, snake, camel, flatTarget) {
  const id = payload?.[snake] ?? payload?.[camel] ?? flatTarget?.[snake] ?? flatTarget?.[camel];
  if (!id && (typeof payload === "string" || typeof payload === "number")) return payload;
  return id;
}

function audioDevice(deviceId, playbackDevices, recordingDevices) {
  const recording = deviceId.startsWith("recording:");
  const kind = recording ? "recording" : "playback";
  const rawId = deviceId.startsWith(kind + ":") ? deviceId.slice(kind.length + 1) : deviceId;
  const devices = recording ? recordingDevices : playbackDevices;
  return { kind, device: devices.find((item) => item.id === rawId) };
}

export function createTargetCore({
  masterIconData,
  focusIconData,
  mediaPlayPauseIconData,
  getSessions,
  getPlaybackDevices,
  getRecordingDevices,
  getFocusedSession,
  getPluginHost,
  getIntegrationDisplayMetadata,
  getIntegrationTargetState,
}) {
  const getSess = (typeof getSessions === "function") ? getSessions : (() => []);
  const getPlayback = (typeof getPlaybackDevices === "function") ? getPlaybackDevices : (() => []);
  const getRecording = (typeof getRecordingDevices === "function") ? getRecordingDevices : (() => []);
  const getFocus = (typeof getFocusedSession === "function") ? getFocusedSession : (() => null);
  const getHost = (typeof getPluginHost === "function") ? getPluginHost : (() => null);
  const getIntegrationMetadata = (typeof getIntegrationDisplayMetadata === "function")
    ? getIntegrationDisplayMetadata
    : (() => null);
  const getIntegrationState = (typeof getIntegrationTargetState === "function")
    ? getIntegrationTargetState
    : (() => null);

  function resolveOsdTarget(target, focusSession) {
    const sessions = getSess();
    const playbackDevices = getPlayback();
    const recordingDevices = getRecording();
    const pluginHost = getHost();
    const currentFocusSession = focusSession || getFocus();

    if (!target) {
      return { label: "Volume", icon_data: masterIconData };
    }
    const focusName = currentFocusSession?.display_name?.trim();
    const targetType = target.type || target.kind || target.target;
    if (typeof target === "string") {
      if (target === "Unset") return null;
      if (target === "MediaControl") return { label: "Media Controls", icon_data: mediaPlayPauseIconData || null };
      const label = stringTargetLabels.get(target);
      if (label) return { label, icon_data: null };
    }
    const profile = targetPayload(target, "Profile", "profile");
    const profileName = typeof profile === "string" ? profile : profile?.name;
    if (profileName) {
      return { label: `Profile: ${profileName}`, icon_data: null };
    }
    if (target === "Master" || targetType === "Master" || target?.Master != null) {
      return { label: "Master", icon_data: masterIconData };
    }
    if (target === "Focus" || targetType === "Focus" || target?.Focus != null) {
      return {
        label: focusName ? `Focused: ${focusName}` : "Focused App",
        icon_data: currentFocusSession?.icon_data ?? focusIconData,
      };
    }
    const brightness = target.MonitorBrightness || target.monitorBrightness || (target === "MonitorBrightness" || targetType === "MonitorBrightness" ? target : null);
    if (brightness) {
      const displayName = String(brightness.display_name || brightness.displayName || "").trim();
      return {
        label: displayName ? `Monitor Brightness: ${displayName}` : "Monitor Brightness",
        icon_data: null,
        icon_kind: "monitor-brightness",
      };
    }

    const appContainer = targetPayload(target, "Application", "application");
    const appName = (typeof appContainer === "string")
      ? appContainer
      : (appContainer?.name ?? appContainer?.appName ?? target.name ?? target.appName);

    if (appName) {
      const session = applicationSessions(sessions, appName)[0];
      const storedLabel = (typeof appContainer === "object" && appContainer)
        ? (appContainer.display_name || appContainer.displayName || appContainer.label)
        : null;
      const storedIcon = (typeof appContainer === "object" && appContainer)
        ? (appContainer.icon_data || appContainer.iconData)
        : null;
      const label = session?.display_name || storedLabel || friendlyAppLabel(appName);
      return {
        label: session ? label : `${label} (Unavailable)`,
        icon_data: iconDataForSession(session) ?? storedIcon ?? iconDataForApplicationName(appName),
      };
    }

    const sessionContainer = targetPayload(target, "Session", "session");
    const sessionId = addressId(sessionContainer, "session_id", "sessionId", target);
    if (sessionId) {
      const session = sessions.find((item) => String(item.id) === String(sessionId));
      return {
        label: session?.display_name || "Application",
        icon_data: iconDataForSession(session),
      };
    }

    const deviceContainer = targetPayload(target, "Device", "device");
    const deviceId = addressId(deviceContainer, "device_id", "deviceId", target);
    if (deviceId) {
      const { kind, device } = audioDevice(deviceId, playbackDevices, recordingDevices);
      return {
        label: device?.display_name || "Audio Device",
        icon_data: device?.icon_data ?? null,
        icon_kind: `${kind}-device`,
      };
    }

    const integration = target.Integration || target.integration;
    if (integration && integration.integration_id) {
      if (pluginHost) {
        const handler = pluginHost.getIntegration(integration.integration_id);
        if (handler && typeof handler.describeTarget === "function") {
          try {
            const desc = handler.describeTarget({ Integration: integration });
            if (desc && desc.label) {
              return {
                ...desc,
                label: desc.ghost ? withUnavailableSuffix(desc.label) : desc.label,
              };
            }
          } catch {
            // ignore
          }
        }
      }

      const data = integration.data || {};
      const metadata = getIntegrationMetadata(integration.integration_id);
      const label = data.label || data.display_label || metadata?.label || null;
      const icon_data = data.icon_data || metadata?.icon_data || null;
      return { label: label || "Integration", icon_data: icon_data || null };
    }

    return { label: "Volume", icon_data: masterIconData };
  }

  function resolveTargetKey(target) {
    const sessions = getSess();

    if (!target) return null;
    const builtInKey = builtInTargetKey(target);
    if (builtInKey) return builtInKey;
    const profile = target.Profile || target.profile;
    if (profile?.name) return `profile:${profile.name}`;

    const integration = getIntegrationTarget(target);
    if (integration && integration.integration_id) {
      const key = integrationTargetKey(integration);
      if (key) {
        return `integration:${key}`;
      }
    }

    const appContainer = target.Application || target.application;
    if (appContainer) {
      if (typeof appContainer === "string") return appContainer.toLowerCase();
      const name = appContainer.name ?? appContainer.appName;
      if (name) return String(name).toLowerCase();
    }
    if (target.type === "Application" && (target.name || target.appName)) {
      return String(target.name || target.appName).toLowerCase();
    }
    if (target.name) return String(target.name).toLowerCase();

    const sessionContainer = target.Session || target.session;
    let sessionId = sessionContainer
      ? addressId(sessionContainer, "session_id", "sessionId")
      : target.session_id || target.sessionId;
    if (sessionId) {
      if (typeof sessionId === "object" && sessionId !== null) {
        sessionId = sessionId.id ?? sessionId.value ?? sessionId;
      }
      const session = sessions.find((s) => String(s.id) === String(sessionId));
      if (session) return normalizeSessionKey(session);
      return `session:${sessionId}`;
    }

    const deviceContainer = target.Device || target.device;
    const deviceId = deviceContainer
      ? typeof deviceContainer === "string" ? deviceContainer : deviceContainer.device_id ?? deviceContainer.deviceId
      : target.device_id || target.deviceId;
    if (deviceId) return String(deviceId);
    return null;
  }

  function targetsMatch(t1, t2, focusSession) {
    if (!t1 || !t2) return false;
    if (t1 === t2) return true;
    if (JSON.stringify(t1) === JSON.stringify(t2)) return true;

    const k1 = resolveTargetKey(t1);
    const k2 = resolveTargetKey(t2);
    if (k1 && k2 && k1 === k2) return true;

    // Integration labels are not unique across plugins or target kinds. For
    // example, OBS and Wave Link can both expose a target named "Browser".
    // Once stable integration keys differ, falling back to display labels would
    // incorrectly mirror UI state between unrelated targets.
    if (getIntegrationTarget(t1) || getIntegrationTarget(t2)) return false;

    const r1 = resolveOsdTarget(t1, focusSession);
    const r2 = resolveOsdTarget(t2, focusSession);
    if (r1 && r2) {
      if (r1.label === r2.label) return true;
      const l1 = String(r1.label).toLowerCase();
      const l2 = String(r2.label).toLowerCase();
      if (l1.includes(l2) || l2.includes(l1)) return true;
    }

    return false;
  }

  function resolveTargetVolume(target) {
    const sessions = getSess();
    const playbackDevices = getPlayback();
    const recordingDevices = getRecording();
    const currentFocusSession = getFocus();

    if (!target) return null;
    if (target === "Master" || target?.Master != null) {
      const master = sessions.find((s) => s.is_master || s.id === "master");
      return master?.volume ?? null;
    }
    if (target === "Focus" || target?.Focus != null) {
      return currentFocusSession?.volume ?? null;
    }
    const descriptor = targetDescriptor(target);
    if ((descriptor && !descriptor.capabilities.feedback) || target?.Profile || target?.profile) {
      return null;
    }

    const appContainer = targetPayload(target, "Application", "application");
    const appName = (typeof appContainer === "string") ? appContainer : (appContainer?.name ?? appContainer?.appName);
    if (appName) {
      const matching = applicationSessions(sessions, appName);
      return matching.length ? matching.reduce((max, s) => Math.max(max, s.volume), -Infinity) : null;
    }

    const sessionContainer = targetPayload(target, "Session", "session");
    const sessionId = addressId(sessionContainer, "session_id", "sessionId");
    if (sessionId) {
      const session = sessions.find((item) => String(item.id) === String(sessionId));
      return session?.volume ?? null;
    }

    const deviceContainer = targetPayload(target, "Device", "device");
    const deviceId = addressId(deviceContainer, "device_id", "deviceId");
    if (deviceId) {
      const { device } = audioDevice(deviceId, playbackDevices, recordingDevices);
      return device?.volume ?? null;
    }

    const integration = target.Integration || target.integration;
    if (integration && integration.integration_id) {
      const integrationState = getIntegrationState(target);
      if (integrationState && typeof integrationState.volume === "number") {
        return integrationState.volume;
      }
    }

    return null;
  }

  function getMuteForTarget(target) {
    const sessions = getSess();
    const playbackDevices = getPlayback();
    const recordingDevices = getRecording();
    const currentFocusSession = getFocus();

    if (!target) return false;

    if (target === "Master" || target?.Master != null) {
      const session = sessions.find((s) => s.is_master);
      return itemIsMuted(session);
    }

    if (target === "Focus" || target?.Focus != null) {
      return itemIsMuted(currentFocusSession);
    }

    const descriptor = targetDescriptor(target);
    if ((descriptor && !descriptor.capabilities.mute) || target?.Profile || target?.profile) {
      return false;
    }

    const appContainer = target.Application || target.application;
    const appName = appContainer?.name ?? target.name;
    if (appName) {
      const session = applicationSessions(sessions, appName)[0];
      return itemIsMuted(session);
    }

    const sessionContainer = target.Session || target.session;
    const sessionId = sessionContainer?.session_id ?? sessionContainer?.sessionId ?? target.session_id;
    if (sessionId) {
      const session = sessions.find((item) => item.id === sessionId);
      return itemIsMuted(session);
    }

    const deviceContainer = target.Device || target.device;
    const deviceId = deviceContainer?.device_id ?? deviceContainer?.deviceId ?? target.device_id;
    if (deviceId) {
      const device = playbackDevices.find((d) => d.id === deviceId)
        || recordingDevices.find((d) => d.id === deviceId);
      return itemIsMuted(device);
    }

    const integration = target.Integration || target.integration;
    if (integration && integration.integration_id) {
      const integrationState = getIntegrationState(target);
      if (integrationState && typeof integrationState.muted === "boolean") {
        return integrationState.muted;
      }
    }

    return false;
  }

  return {
    stableStringify,
    integrationTargetKey,
    normalizeSessionKey,
    resolveOsdTarget,
    resolveTargetKey,
    targetsMatch,
    resolveTargetVolume,
    getVolumeForTarget: resolveTargetVolume,
    getMuteForTarget,
  };
}
