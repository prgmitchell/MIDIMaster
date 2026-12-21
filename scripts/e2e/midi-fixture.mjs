import assert from "node:assert/strict";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { eventually } from "./desktop.mjs";

const synth = "Microsoft GS Wavetable Synth";
const desk = { inputs: ["Desk"], outputs: [synth, "Desk"] };
const route = {
  input_device_id: "midi:0",
  input_device_name: "Desk",
  output_device_id: "midi:1",
  output_device_name: "Desk",
  enabled: true,
  periodic_feedback: false,
};
const pads = { ...route, input_device_id: "midi:1", input_device_name: "Pads" };
const shared = { inputs: ["Desk", "Pads"], outputs: desk.outputs };

function binding(id, controller, msg_type = "ControlChange", channel = 0) {
  const button = msg_type === "Note";
  return {
    id,
    name: id,
    device_id: route.input_device_id,
    control: { channel, controller, msg_type },
    control_kind: button ? "Button" : "Continuous",
    targets: [
      {
        Integration: {
          integration_id: "perf-plugin",
          kind: "channel",
          data: { identifier: id, action_kind: button ? "stateful" : "continuous" },
        },
      },
    ],
    action: button ? "ToggleEffect" : "Volume",
    mode: "Absolute",
    deadzone: 0,
    debounce_ms: 0,
    feedback_enabled: true,
  };
}

async function setPorts(app, ports) {
  const file = join(app.data, "e2e-midi.json");
  await writeFile(file + ".tmp", JSON.stringify(ports));
  await rename(file + ".tmp", file);
}

// Start the real desktop from a saved profile with isolated MIDI ports.
// Restore the suite's files on exit.
async function withSurface(
  app,
  {
    bindings,
    routes = [route],
    ports = desk,
    configured = true,
    targetStates = [],
    inTray = false,
    legacyFeedback = false,
    networkMode = "offline",
  },
  run,
) {
  const { name, osd_settings } = await app.invoke("get_active_profile");
  const path = join(app.data, "profiles.json");
  const settingsPath = join(app.data, "app_settings.json");
  await app.stop();
  const original = await readFile(path);
  const settings = inTray && (await readFile(settingsPath));
  try {
    if (settings) {
      await writeFile(settingsPath, JSON.stringify({ ...JSON.parse(settings), start_in_tray: true }));
    }
    await setPorts(app, ports);
    await writeFile(
      path,
      JSON.stringify([
        {
          name,
          bindings,
          target_states: targetStates,
          osd_settings: { ...osd_settings, enabled: false },
          midi_device_preference: { routes },
          midi_device_preference_set: configured,
          ...(!legacyFeedback && { midi_feedback_defaults_version: 1 }),
        },
      ]),
    );
    await app.start(networkMode);
    await eventually(
      () => app.eval("window.__MIDIMASTER_PERF__.snapshot().entries.some(e => e.name === 'midi-ready')"),
      "MIDI startup",
    );
    assert.deepEqual(
      (await app.invoke("get_active_profile")).bindings.map((b) => b.id),
      bindings.map((b) => b.id),
    );
    await run(name);
  } finally {
    await app.stop();
    if (settings) await writeFile(settingsPath, settings);
    await writeFile(path, original);
    await unlink(join(app.data, "e2e-midi.json"));
    await app.start();
  }
}

const send = (app, messages, inputDeviceId = route.input_device_id) =>
  app.invoke("e2e_midi_input", { inputDeviceId, messages });
const feedback = (app, bindingId, value) =>
  app.invoke("set_binding_feedback", { bindingId, value, silent: true });

const output = async (app) => (await app.invoke("e2e_midi_output")).map(([, , raw]) => raw);
const snapshot = (app) => app.invoke("perf_audit_snapshot");
const cc = (controller, value) => [0xb0, controller, value];
const note = (controller, value) => [0x90, controller, value];

async function monitor(app, event = "midi_event") {
  await app.eval(`(async () => {
    window.__received = [];
    await window.__TAURI__.event.listen(${JSON.stringify(event)}, e => window.__received.push(e.payload));
  })()`);
  return async (count) => {
    await eventually(() => app.eval(`window.__received.length >= ${count}`), `${count} ${event} events`);
    return app.eval("window.__received.splice(0)");
  };
}

async function receive(app, expected, timeout, listenFromMs = 0) {
  const packets = [];
  await eventually(
    async () => {
      const batch = await app.invoke("e2e_midi_output");
      packets.push(...batch.filter(([, ms]) => ms >= listenFromMs));
      return expected.every((bytes) => packets.some(([, , raw]) => isDeepStrictEqual(raw, bytes)));
    },
    "MIDI output " + JSON.stringify(expected),
    timeout,
  );
  return packets;
}

export {
  synth,
  desk,
  route,
  pads,
  shared,
  binding,
  setPorts,
  withSurface,
  send,
  feedback,
  output,
  snapshot,
  cc,
  note,
  monitor,
  receive,
};
