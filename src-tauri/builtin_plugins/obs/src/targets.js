import { integrationTarget } from "../../../plugin_sources/shared/catalog.js";
export const outputActions = {
  ToggleRecord: "Record",
  ToggleStream: "Stream",
  ToggleVirtualCam: "VirtualCam",
  ToggleReplayBuffer: "ReplayBuffer",
};

export const actionLabels = {
  ToggleRecord: "Toggle Recording",
  StartRecord: "Start Recording",
  StopRecord: "Stop Recording",
  ToggleStream: "Toggle Streaming",
  ToggleVirtualCam: "Toggle Virtual Camera",
  ToggleReplayBuffer: "Toggle Replay Buffer",
  ToggleStudioMode: "Toggle Studio Mode",
};

export function titleCaseAction(a) {
  return actionLabels[a] || a;
}

export function momentaryAction(label, value = "Volume") {
  return { label, value, behavior: "momentary" };
}

export function statefulAction(label, value = "ToggleMute") {
  return { label, value, behavior: "stateful" };
}

export function obsActionKind(action) {
  return String(action || "").startsWith("Toggle") ? "stateful" : "momentary";
}

export function makeActionTarget(action) {
  return integrationTarget("obs", "action", { action, action_kind: obsActionKind(action) });
}

export function makeSceneTarget(sceneName) {
  return integrationTarget("obs", "scene", { scene_name: String(sceneName), action_kind: "momentary" });
}

export function makeSourceToggleTarget(sceneName, sourceName) {
  return integrationTarget("obs", "source", {
    scene_name: String(sceneName),
    source_name: String(sourceName),
    action_kind: "stateful",
  });
}

export function sourceVisibilityKey(sceneName, sourceName) {
  return `${String(sceneName || "")}\u0000${String(sourceName || "")}`;
}
