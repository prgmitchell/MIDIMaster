import assert from "node:assert/strict";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eventually, pause } from "./desktop.mjs";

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

// Start the real desktop from a saved profile. Only the driver and the
// destination integration are synthetic. Restore the suite's files on exit.
async function withSurface(app, { bindings, routes = [route], ports = desk }, run) {
  const { name, osd_settings } = await app.invoke("get_active_profile");
  const path = join(app.data, "profiles.json");
  await app.stop();
  const original = await readFile(path);
  try {
    await setPorts(app, ports);
    await writeFile(
      path,
      JSON.stringify([
        {
          name,
          bindings,
          osd_settings: { ...osd_settings, enabled: false },
          midi_device_preference: { routes },
          midi_device_preference_set: true,
        },
      ]),
    );
    await app.start();
    await eventually(
      () => app.eval("window.__MIDIMASTER_PERF__.snapshot().entries.some(e => e.name === 'midi-ready')"),
      "MIDI startup",
    );
    assert.deepEqual(
      (await app.invoke("get_active_profile")).bindings.map((b) => b.id),
      bindings.map((b) => b.id),
    );
    await run();
  } finally {
    await app.stop();
    await writeFile(path, original);
    await unlink(join(app.data, "e2e-midi.json"));
    await app.start();
  }
}

const send = (app, messages, inputDeviceId = route.input_device_id) =>
  app.invoke("e2e_midi_input", { inputDeviceId, messages });
const feedback = (app, bindingId, value) =>
  app.invoke("set_binding_feedback", { bindingId, value, silent: true });

async function receive(app, expected, timeout) {
  const packets = [];
  await eventually(
    async () => {
      packets.push(...(await app.invoke("e2e_midi_output")));
      return expected.every((bytes) => packets.some(([, , raw]) => String(raw) === String(bytes)));
    },
    "MIDI output " + JSON.stringify(expected),
    timeout,
  );
  return packets;
}

export const midiSurfaces = [
  [
    "startup replays current motor, meter and button feedback when the controller misses early writes",
    async (app) => {
      const motor = {
        ...binding("motor", 224, "PitchBend"),
        led_enabled: true,
        led_control: {
          device_id: route.input_device_id,
          channel: 0,
          controller: 0,
          msg_type: "ChannelPressure",
        },
      };
      const light = binding("light", 16, "Note");
      await withSurface(
        app,
        {
          bindings: [motor, light],
          ports: { inputs: desk.inputs, outputs: [synth] },
        },
        async () => {
          assert.deepEqual(await app.invoke("get_midi_route_health"), []);
          // These are the only initial samples the plugin publishes.
          await feedback(app, motor.id, 0.5);
          await feedback(app, light.id, 1);
          await setPorts(app, desk);
          const lit = [0x90, 16, 127];
          const initial = [lit, [0xd0, 6], [0xe0, 0, 64]];
          // Discard everything the port accepted before the board was listening.
          await receive(app, initial);
          const replay = await receive(app, initial, 5000);
          assert.ok(replay.every(([port]) => port === "Desk"));
          assert.ok(replay.find(([, , bytes]) => bytes[0] === 0xe0)[1] >= 2000);

          // A change during startup must replace the earlier position on replay.
          await feedback(app, motor.id, 0.25);
          const current = [
            [0xe0, 0, 32],
            [0xd0, 3],
          ];
          await receive(app, current);
          for (const due of [10000, 30000]) {
            const packets = await receive(app, [lit, ...current], 24000);
            const moves = packets.filter(([, , bytes]) => bytes[0] === 0xe0);
            assert.equal(moves.length, 1);
            assert.ok(moves[0][1] >= due);
          }
          await app.click(".midi-routes-button");
          assert.equal(
            await app.query("#midi-route-periodic-0", "e.getAttribute('aria-pressed')"),
            "false",
          );
          await app.click("#midi-route-resync-0");
          await receive(app, [lit, ...current]);
          await app.click("#midi-routes-cancel");
          await send(app, [
            [0x90, 16, 127],
            [0x80, 16, 0],
          ]);
          await receive(app, [[0x90, 16, 0]]);
          await pause(1200);
          assert.ok((await app.invoke("e2e_midi_output")).every(([, , bytes]) => bytes[0] !== 0xe0));
        },
      );
    },
  ],
];
