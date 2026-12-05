function startupToggle(key, id, label, paths) {
  return { key, id, ref: key + "Select", label, paths };
}

export const STARTUP_TOGGLES = [
  startupToggle("startWithWindows", "start-with-windows", "Start with Windows",
    ["M12 3v7", "M7.05 6.35a8 8 0 1 0 9.9 0"]),
  startupToggle("startInTray", "start-in-tray", "Start in tray",
    ["M12 4v9", "m8.5 9.5 3.5 3.5 3.5-3.5", "M5 16h14l-1.5 4h-11L5 16Z"]),
  startupToggle("minimizeToTray", "minimize-to-tray", "Minimize to tray",
    ["M5 6h14", "M9 11h6", "M12 13v5", "m9 16 3 3 3-3"]),
  startupToggle("exitToTray", "exit-to-tray", "Exit to tray",
    ["M14 7h4v10h-4", "M10 9 7 12l3 3", "M7 12h9"]),
];

export const UPDATE_TOGGLE = {
  key: "autoCheckUpdates", id: "auto-check-updates-button", ref: "autoCheckUpdatesButton",
  label: "Automatically check for updates", paths: ["M12 5v4l2.5 2.5", "M20 12a8 8 0 1 1-2.35-5.65", "M20 4v5h-5"],
};
export const PREFERENCE_TOGGLES = [...STARTUP_TOGGLES, UPDATE_TOGGLE];

function appearanceRange(id, key, label, initial, min = 0, max = 100, unit = "%") {
  return { id: "appearance-" + id, key, label, initial, min, max, unit };
}

export const APPEARANCE_RANGES = [
  appearanceRange("temperature", "colorTemperature", "Color Temperature", 50),
  appearanceRange("background-glow", "backgroundGlow", "Background Glow", 30),
  appearanceRange("font-size", "fontSize", "Font Size", 14, 11, 18, "px"),
  appearanceRange("surface-contrast", "surfaceContrast", "Surface Contrast", 50),
  appearanceRange("icon-glow", "iconGlow", "Icon Glow", 50),
];

export const OSD_RANGES = [
  { id: "osd-transparency", key: "opacity", ref: "osdTransparency", labelKey: "settings.transparency",
    label: "Transparency", min: 35, max: 100, initial: 96 },
  { id: "osd-scale", key: "scale", ref: "osdScale", labelKey: "settings.size",
    label: "Size", min: 75, max: 150, step: 5, initial: 100 },
];

export const VIRTUAL_GAIN_RANGES = [
  { id: "virtual-audio-microphone-gain", key: "microphone_gain_db", legacy: "mic_gain_db",
    ref: "virtualAudioMicrophoneGain", labelKey: "virtualAudio.microphoneGain", label: "Microphone gain",
    min: -24, max: 24, initial: 0, unit: " dB" },
  { id: "virtual-audio-soundboard-gain", key: "soundboard_gain_db", legacy: "soundboard_bus_gain_db",
    ref: "virtualAudioSoundboardGain", labelKey: "virtualAudio.soundboardGain", label: "Soundboard gain",
    min: -24, max: 12, initial: -6, unit: " dB" },
];
