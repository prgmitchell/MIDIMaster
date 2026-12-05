function builtIn(type, pickerKind, labelKey, {
  iconKind = pickerKind.replace(/-target$/, ""),
  category = "system",
  controls = ["button"],
  actions = [type],
  feedback = false,
} = {}) {
  const value = controls.includes("continuous");
  const mute = actions.includes("ToggleMute");
  return Object.freeze({
    type, pickerKind, pickerValue: pickerKind, labelKey, category, iconKind,
    key: "::" + pickerKind.replace(/-target$/, "") + "::",
    controls: Object.freeze(controls),
    actions: Object.freeze(actions),
    capabilities: Object.freeze({ value, mute, feedback }),
  });
}

const volumeTarget = { controls: ["continuous", "button"], actions: ["Volume", "ToggleMute"], feedback: true };
const descriptors = [
  builtIn("Master", "master", "targets.master", volumeTarget),
  builtIn("Focus", "focus", "targets.focus", {
    ...volumeTarget, category: "applications",
  }),
  builtIn("MonitorBrightness", "monitor-brightness", "targets.monitorBrightness", {
    controls: ["continuous"], actions: ["Volume"],
  }),
  builtIn("MediaControl", "media-control", "targets.mediaControls", {
    iconKind: "media-play-pause", actions: ["MediaPlayPause", "MediaNextTrack", "MediaPrevTrack", "MediaStop"],
  }),
  builtIn("CaptureControl", "capture-control", "targets.captureControls", {
    iconKind: "capture", actions: ["FullScreenshot", "SnipScreenshot", "ToggleScreenRecording"],
  }),
  builtIn("Macro", "macro-target", "macro.title"),
  builtIn("Soundboard", "soundboard-target", "soundboard.title"),
  builtIn("Hotkey", "hotkey-target", "targets.hotkey"),
  builtIn("OpenApplication", "open-application-target", "targets.openApplication"),
  builtIn("AutoHotkeyScript", "autohotkey-script-target", "targets.autoHotkeyScript", {
    actions: ["RunAutoHotkeyScript"],
  }),
];

export const BUILT_IN_TARGETS = Object.freeze(
  Object.fromEntries(descriptors.map((entry) => [entry.type, entry])),
);

const descriptorByPickerKind = new Map(
  Object.values(BUILT_IN_TARGETS).map((descriptor) => [descriptor.pickerKind, descriptor]),
);

export const ACTION_CATALOG = Object.freeze({
  Volume: { labelKey: "targets.action.setValue", role: "value" },
  ToggleMute: { labelKey: "targets.action.toggleMute", role: "state" },
  ToggleEffect: { labelKey: null, role: "state" },
  SetMainOutputDevice: { labelKey: null, role: "command" },
  SetDefaultDevice: { labelKey: "targets.action.setDefault", role: "command" },
  OpenApplication: { labelKey: "targets.openApplication", role: "command" },
  FocusWindow: { labelKey: "targets.action.focusWindow", role: "command" },
  FullScreenshot: { labelKey: "targets.action.fullScreenshot", role: "command" },
  SnipScreenshot: { labelKey: "targets.action.snipScreenshot", role: "command" },
  ToggleScreenRecording: { labelKey: "targets.action.toggleScreenRecording", role: "command" },
  MediaPlayPause: { labelKey: "targets.action.mediaPlayPause", role: "command" },
  MediaNextTrack: { labelKey: "targets.action.mediaNextTrack", role: "command" },
  MediaPrevTrack: { labelKey: "targets.action.mediaPrevTrack", role: "command" },
  MediaStop: { labelKey: "targets.action.mediaStop", role: "command" },
  Hotkey: { labelKey: "targets.hotkey", role: "command" },
  RunAutoHotkeyScript: { labelKey: "targets.autoHotkeyScript", role: "command" },
  SwitchProfile: { macroAllowed: false, labelKey: "targets.switchProfile", role: "command" },
  Macro: { macroAllowed: false, labelKey: "macro.title", role: "command" },
  Soundboard: { macroAllowed: false, labelKey: "soundboard.title", role: "command" },
});

export const MEDIA_ACTIONS = BUILT_IN_TARGETS.MediaControl.actions;

export function targetType(target) {
  if (!target) return null;
  if (typeof target === "string") return target === "Unset" ? null : target;
  if (typeof target !== "object") return null;

  for (const type of Object.keys(BUILT_IN_TARGETS)) {
    if (Object.hasOwn(target, type) || Object.hasOwn(target, lowerFirst(type))) return type;
  }

  const explicit = String(target.type || target.kind || target.target || "");
  if (BUILT_IN_TARGETS[explicit]) return explicit;
  if (target.Profile || target.profile || explicit === "Profile") return "Profile";
  if (target.Session || target.session || explicit === "Session") return "Session";
  if (target.Application || target.application || explicit === "Application") return "Application";
  if (target.Device || target.device || explicit === "Device") return "Device";
  if (target.Integration || target.integration || explicit === "Integration") return "Integration";
  return null;
}

export function targetDescriptor(target) {
  return BUILT_IN_TARGETS[targetType(target)] || null;
}

export function isTargetAssigned(target) {
  return Boolean(targetType(target));
}

export function isTargetComplete(target) {
  const type = targetType(target);
  if (!type) return false;
  if (BUILT_IN_TARGETS[type]) return true;

  const payload = target?.[type] || target?.[lowerFirst(type)] || target;
  if (type === "Profile") return hasText(payload?.name);
  if (type === "Session") return hasText(payload?.session_id ?? payload?.sessionId);
  if (type === "Application") return hasText(payload?.name ?? payload?.appName);
  if (type === "Device") return hasText(payload?.device_id ?? payload?.deviceId);
  if (type === "Integration") {
    return hasText(payload?.integration_id ?? payload?.integrationId) && hasText(payload?.kind);
  }
  return false;
}

export function builtInTargetKey(target) {
  const descriptor = targetDescriptor(target);
  if (!descriptor) return null;
  if (descriptor.type !== "MonitorBrightness") return descriptor.key;
  const payload = target?.MonitorBrightness || target?.monitorBrightness;
  const monitorId = payload?.monitor_id ?? payload?.monitorId;
  return monitorId ? `monitor-brightness:${monitorId}` : descriptor.key;
}

export function targetFromPickerKind(kind) {
  return descriptorByPickerKind.get(String(kind || ""))?.type;
}

export function pickerMetadataForTarget(target) {
  const descriptor = targetDescriptor(target);
  if (!descriptor) return null;
  if (descriptor.type !== "MonitorBrightness") {
    return {
      value: descriptor.pickerValue,
      kind: descriptor.pickerKind,
      labelKey: descriptor.labelKey,
      iconKind: descriptor.iconKind,
    };
  }

  const payload = target?.MonitorBrightness || target?.monitorBrightness;
  const monitorId = payload?.monitor_id ?? payload?.monitorId;
  return {
    value: monitorId ? `monitor-brightness:${monitorId}` : descriptor.pickerValue,
    kind: descriptor.pickerKind,
    labelKey: descriptor.labelKey,
    label: payload?.display_name ?? payload?.displayName ?? null,
    iconKind: descriptor.iconKind,
  };
}

export function actionDefinition(action) {
  return ACTION_CATALOG[String(action || "")] || null;
}

function lowerFirst(value) {
  return value.charAt(0).toLowerCase() + value.slice(1);
}

function hasText(value) {
  return Boolean(String(value ?? "").trim());
}

/** Navigation entries are distinct from assignable targets; order is part of the picker UI. */
const PICKER_ROOTS = [
  { type: "Master" },
  { type: "Focus" },
  { type: "MonitorBrightness", value: "monitor-brightness-root", kind: "monitor-brightness-root" },
  { type: "Macro" },
  { type: "Soundboard" },
  { type: "MediaControl" },
  {
    value: "window-focus",
    kind: "action-root",
    labelKey: "targets.windowFocus",
    iconKind: "window-focus",
    controls: ["button"],
  },
  { type: "CaptureControl", value: "capture", kind: "action-root" },
  { type: "Hotkey" },
  { type: "OpenApplication" },
  { type: "AutoHotkeyScript" },
  {
    value: "profile-switch-root",
    kind: "profile-switch-root",
    labelKey: "targets.switchProfile",
    iconKind: "profile-switch",
    controls: ["button"],
  },
];

/** @returns {Array<object>} Built-in picker roots, before discovered applications/devices/plugins. */
export function builtInPickerOptions(isButton, translate, icons = {}) {
  const control = isButton ? "button" : "continuous";
  return PICKER_ROOTS.flatMap((entry) => {
    const descriptor = entry.type ? BUILT_IN_TARGETS[entry.type] : entry;
    if (!descriptor.controls.includes(control)) return [];
    const icon = icons[descriptor.iconKind];
    return [
      {
        value: entry.value ?? descriptor.pickerValue,
        label: translate(descriptor.labelKey),
        ...(descriptor.type === "MonitorBrightness"
          ? { icon_kind: descriptor.iconKind }
          : { icon_data: icon }),
        kind: entry.kind ?? descriptor.pickerKind,
      },
    ];
  });
}

/** Shared labels and roles; context may override a label without redefining the action. */
export function actionPickerOption(action, translate, iconData, overrides = {}) {
  const definition = actionDefinition(action);
  return {
    value: action,
    label: overrides.label ?? translate(definition?.labelKey || action),
    kind: "action",
    icon_data: iconData,
    role: definition?.role || "command",
    ...overrides,
  };
}
