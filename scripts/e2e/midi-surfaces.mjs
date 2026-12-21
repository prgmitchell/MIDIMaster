import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { eventually, pause } from "./desktop.mjs";
import {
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
} from "./midi-fixture.mjs";

export const midiSurfaces = [
  [
    "MIDI tray startup upgrades a silent network route and restores feedback after all startup retries",
    async (app) => {
      const ports = { inputs: ["Rex"], outputs: [synth, "Rex"] };
      const routes = [{ ...route, input_device_name: "Rex", output_device_name: "Rex" }];
      const motors = [1, 2, 3, 4, 5, 7].map((strip) => binding("motor-" + strip, 224, "PitchBend", strip));
      const light = binding("light", 16, "Note");
      const bindings = [...motors, light];
      await withSurface(app, { bindings, ports, routes, inTray: true, legacyFeedback: true }, async () => {
        assert.equal(await app.invoke("plugin:window|is_visible", { label: "main" }), false);
        const profile = await app.invoke("get_active_profile");
        assert.deepEqual(profile.midi_device_preference.routes, [{ ...routes[0], periodic_feedback: true }]);
        const expected = [note(16, 127)];
        await feedback(app, light.id, 1);
        for (const [i, motor] of motors.entries()) {
          await feedback(app, motor.id, (i + 1) / 16);
          expected.push([0xe0 + motor.control.channel, 0, 8 * (i + 1)]);
        }

        // The driver accepts every write, but the receiver only starts listening
        // after the last startup burst. No input, reconnect or Resync follows.
        await eventually(
          async () =>
            (await app.invoke("e2e_midi_output")).some(([, ms, [status]]) => ms >= 30000 && status === 0xe7),
          "last startup replay",
          35000,
        );
        await pause(2000);
        await output(app);
        const restored = await receive(app, expected, 12000);
        assert.ok(restored.every(([port, ms]) => port === "Rex" && ms >= 32000));
      });
    },
  ],
  [
    "MIDI tray startup restores all 40 addresses on late controller input without a manual resync",
    async (app) => {
      const ports = { inputs: ["Rex"], outputs: [synth, "Rex"] };
      const routes = [{ ...route, input_device_name: "Rex", output_device_name: "Rex" }];
      const motors = Array.from({ length: 8 }, (_, strip) => ({
        ...binding("motor-" + strip, 224, "PitchBend", strip),
        led_enabled: true,
        led_control: {
          device_id: route.input_device_id,
          channel: 0,
          controller: strip,
          msg_type: "ChannelPressure",
        },
      }));
      const buttons = Array.from({ length: 24 }, (_, i) => binding("lamp-" + i, i, "Note"));
      const bindings = [...motors, ...buttons];
      await withSurface(app, { bindings, ports, routes, inTray: true }, async () => {
        assert.equal(await app.invoke("plugin:window|is_visible", { label: "main" }), false);
        // A MIDI clock and active sensing don't indicate a usable control surface.
        await send(app, [[0xf8], [0xfe]]);
        const expected = [];
        for (const [strip, motor] of motors.entries()) {
          const level = (strip + 1) / 16;
          await feedback(app, motor.id, level);
          expected.push([0xe0 + strip, 0, 8 * (strip + 1)], [0xd0, 16 * strip + Math.round(12 * level)]);
        }
        const lamps = buttons.map((_, i) => note(i, i % 3 === 1 ? 127 : 0));
        for (const [i, button] of buttons.entries()) await feedback(app, button.id, lamps[i][2] / 127);

        // The port stays open. Its peer misses every write through the last startup replay.
        await eventually(
          async () =>
            (await app.invoke("e2e_midi_output")).some(([, ms, bytes]) => ms >= 30000 && bytes[0] === 0xe0),
          "last timed motor replay",
          35000,
        );
        const events = await monitor(app);
        await send(app, [note(1, 127), note(1, 0)]);
        const [press] = await events(2);
        assert.equal(press.mapped.binding_id, buttons[1].id);
        assert.equal(press.mapped.toggle, false);
        lamps[1] = note(1, 0);
        const restored = await receive(app, [...expected, ...lamps], 3500);
        assert.ok(restored.every(([port]) => port === "Rex"));
        assert.equal(restored.filter(([, , [status]]) => (status & 0xf0) === 0xe0).length, 8);
        assert.ok(!restored.some(([, , m]) => m[0] === 0x90 && m[1] === 1 && m[2] === 127));

        // Ordinary input and meter decay refreshes must not keep driving the motors.
        await send(app, [note(2, 127), note(2, 0)]);
        const next = await receive(app, [note(2, 127)]);
        await pause(1700);
        const subsequent = [...next.map(([, , raw]) => raw), ...(await output(app))];
        assert.ok(subsequent.every(([status]) => (status & 0xf0) !== 0xe0));
      });
    },
  ],
  [
    "MIDI routing discovers a late first surface and respects a saved empty selection",
    async (app) => {
      const ports = { inputs: desk.inputs, outputs: [synth] };
      await withSurface(app, { bindings: [], configured: false, ports, routes: [] }, async () => {
        assert.deepEqual(await app.invoke("get_midi_route_health"), []);
        await setPorts(app, desk);
        await eventually(
          async () => (await app.invoke("get_midi_route_health"))[0]?.connected,
          "automatic connection when the output appears",
        );
        await eventually(
          () => app.query("#midi-device", "e.title === 'Desk'"),
          "connected surface in the toolbar",
        );
        const saved = (await app.invoke("get_active_profile")).midi_device_preference.routes[0];
        assert.equal(saved.output_device_id, "midi:1");
        assert.equal(saved.periodic_feedback, true);
        await app.click(".midi-routes-button");
        const refresh = () => app.query("#midi-route-periodic-0", "e.getAttribute('aria-pressed')");
        assert.equal(await refresh(), "true");
        await app.click("#midi-route-periodic-0");
        await app.click("#midi-routes-apply");
        await eventually(
          async () =>
            (await app.invoke("get_active_profile")).midi_device_preference.routes[0].periodic_feedback === false,
          "refresh disabled for the new route",
        );
        await app.stop();
        await app.start();
        await eventually(() => app.query("#midi-device", "e.title === 'Desk'"), "restored route");
        await app.click(".midi-routes-button");
        assert.equal(await refresh(), "false");
        await app.click("#midi-routes-cancel");
      });
      await withSurface(app, { bindings: [], routes: [] }, async () => {
        assert.deepEqual(await app.invoke("get_midi_route_health"), []);
        assert.deepEqual((await app.invoke("get_active_profile")).midi_device_preference.routes, []);
      });
    },
  ],
  [
    "MIDI routing shows live inputs only and never borrows a second controller's mapping",
    async (app) => {
      const routes = [
        route,
        pads,
        { ...route, input_device_id: "midi:2", input_device_name: "Missing" },
        { ...route, input_device_id: "midi:3", input_device_name: "Disabled", enabled: false },
      ];
      const fader = binding("fader", 1);
      const button = { ...binding("pads", 2, "Note"), device_id: pads.input_device_id };
      await withSurface(app, { bindings: [fader, button], ports: shared, routes }, async () => {
        await eventually(
          () => app.query("#midi-device", "e.title === 'Desk, Pads'"),
          "both live controllers in the toolbar",
        );
        const profile = await app.invoke("get_active_profile");
        assert.deepEqual(profile.midi_device_preference.routes, routes);
        const events = await monitor(app);
        await send(app, [cc(1, 88), note(2, 127)], pads.input_device_id);
        const [wrong, correct] = await events(2);
        assert.equal(wrong.mapped, undefined);
        assert.equal(correct.mapped.binding_id, button.id);
        await app.invoke("stop_midi_route", { inputDeviceId: route.input_device_id });
        await assert.rejects(send(app, [cc(1, 42)]), /not connected/);
        await send(app, [note(2, 0), cc(1, 98), note(2, 64), note(2, 0)], pads.input_device_id);
        const rest = await events(4);
        assert.deepEqual(
          rest.map((e) => e.value),
          [0, 98, 64, 0],
        );
        assert.equal(rest[1].mapped, undefined);
        assert.equal(rest[2].mapped.toggle, false);
        assert.deepEqual(
          (await snapshot(app)).synthetic_targets.map((t) => t.binding_id),
          [button.id],
        );
      });
    },
  ],
  [
    "MIDI routing migrates controls only after the replacement opens and leaves a held button intact",
    async (app) => {
      const fader = {
        ...binding("fader", 1),
        mute_control: { device_id: route.input_device_id, channel: 0, controller: 3 },
      };
      const hold = {
        ...binding("hold", 2, "Note"),
        device_id: pads.input_device_id,
        action: "SetMainOutputDevice",
        button_light_behavior: "Pressed",
      };
      await withSurface(
        app,
        { bindings: [fader, hold], ports: shared, routes: [route, pads] },
        async (expectedProfileName) => {
          const moved = { ...route, input_device_id: "midi:2" };
          const apply = () =>
            app.invoke("start_midi_device_routes", { routes: [moved, pads], expectedProfileName });
          const assignments = async () => {
            const profile = await app.invoke("get_active_profile");
            const owner = profile.bindings[0];
            return [
              profile.midi_device_preference.routes[0].input_device_id,
              owner.device_id,
              owner.mute_control.device_id,
            ];
          };
          await send(app, [note(2, 127)], pads.input_device_id);
          await receive(app, [note(2, 127)]);
          const failed = await apply();
          assert.equal(failed.complete, false);
          assert.deepEqual(
            failed.connectedRoutes.map((r) => r.input_device_id),
            [pads.input_device_id],
          );
          assert.deepEqual(await assignments(), Array(3).fill(route.input_device_id));
          await setPorts(app, { ...shared, inputs: ["Other", "Pads", "Desk"] });
          assert.equal((await apply()).complete, true);
          assert.deepEqual(await assignments(), Array(3).fill(moved.input_device_id));
          const persisted = () => readFile(join(app.data, "profiles.json"), "utf8");
          const saved = await persisted();
          assert.equal(
            JSON.parse(saved).find((p) => p.name === expectedProfileName).bindings[0].device_id,
            moved.input_device_id,
          );
          assert.equal((await apply()).complete, true);
          assert.equal(await persisted(), saved);
          await output(app);
          await receive(app, [note(2, 127)], 1000);
          await send(app, [note(2, 0)], pads.input_device_id);
          await receive(app, [note(2, 0)]);
          await send(app, [cc(1, 71), cc(3, 127), cc(3, 0)], moved.input_device_id);
          await receive(app, [cc(1, 71), cc(3, 127)]);
        },
      );
    },
  ],
  [
    "MIDI ring feedback reconnects after a partial write and resyncs the latest value in order",
    async (app) => {
      const name = "X-TOUCH MINI";
      const ring = binding("ring", 1);
      await withSurface(
        app,
        {
          bindings: [ring],
          ports: { inputs: desk.inputs, outputs: [synth, name] },
          routes: [{ ...route, output_device_name: name }],
        },
        async () => {
          const mode = cc(1, 2);
          const half = cc(9, 7);
          const high = cc(9, 11);
          // The driver accepts the mode byte and rejects the first value write.
          await app.invoke("e2e_midi_output", { failNext: half });
          await feedback(app, ring.id, 0.5);
          assert.deepEqual(await output(app), [mode, mode, half]);
          await feedback(app, ring.id, 0.8);
          await feedback(app, ring.id, 0.8);
          assert.deepEqual(await output(app), [high]);
          await app.invoke("resync_midi_feedback", { inputDeviceId: route.input_device_id });
          const replay = await receive(app, [mode, high]);
          assert.deepEqual(
            replay.map(([, , bytes]) => bytes),
            [mode, high],
          );
        },
      );
    },
  ],
  [
    "MIDI removal retries a failed light clear once and never relights it on resync",
    async (app) => {
      const light = binding("removed", 11, "Note");
      const keep = binding("keep", 12, "Note");
      await withSurface(app, { bindings: [light, keep] }, async (expectedProfile) => {
        await feedback(app, light.id, 1);
        await feedback(app, keep.id, 1);
        await receive(app, [note(11, 127), note(12, 127)]);
        const off = note(11, 0);
        await app.invoke("e2e_midi_output", { failNext: off });
        await app.invoke("edit_profile_bindings", { expectedProfile, edits: { removeIds: [light.id] } });
        const cleared = await receive(app, [off, note(12, 127)]);
        assert.deepEqual(
          cleared.map(([, , m]) => m).filter((m) => m[1] === 11),
          [off],
        );
        await app.invoke("resync_midi_feedback", { inputDeviceId: route.input_device_id });
        const replay = await receive(app, [note(12, 127)]);
        assert.ok(replay.every(([, , bytes]) => bytes[1] === 12));
      });
    },
  ],
  [
    "MIDI shared outputs isolate periodic feedback and recover both meter strips on a Korg scene load",
    async (app) => {
      const bindings = [route, pads].map(({ input_device_id: device_id }, strip) => ({
        ...binding("strip-" + strip, 224, "PitchBend", strip),
        device_id,
        led_enabled: true,
        led_control: { device_id, channel: 0, controller: strip, msg_type: "ChannelPressure" },
      }));
      await withSurface(app, { bindings, ports: shared, routes: [route, pads] }, async () => {
        // Leave both meter segments at zero so the hardware decay refresh is idle.
        // Change both pitch bytes so a stale low byte would create an extra
        // motor message if it were mistaken for part of the address.
        await feedback(app, "strip-0", 1 / 3);
        await feedback(app, "strip-0", 1 / 32);
        await feedback(app, "strip-1", 1 / 64);
        const a = [
          [0xd0, 0],
          [0xe0, 0, 4],
        ];
        const b = [
          [0xd0, 16],
          [0xe1, 0, 2],
        ];
        const both = [a[0], b[0], a[1], b[1]];
        await receive(app, both);
        await receive(app, both, 5000); // first automatic replay
        const scene = [0xf0, 0x42, 0x4f, 0, 1, 0x37, 2, 0, 0, 0x4f, 4, 0xf7];
        await send(app, [
          cc(21, 127),
          scene.slice(0, -1),
          ...[
            [1, 0x41],
            [2, 0x50],
            [5, 0x36],
            [9, 0x14],
            [10, 5],
          ].map(([index, byte]) => scene.with(index, byte)),
        ]);
        await pause(1100);
        assert.deepEqual(await output(app), []);
        await send(app, [scene]);
        const restored = await receive(app, both, 2500);
        assert.deepEqual(
          restored.map(([, , m]) => m),
          both,
        );
        await app.click(".midi-routes-button");
        await app.click("#midi-route-periodic-1");
        await app.click("#midi-routes-apply");
        await eventually(
          async () =>
            (await app.invoke("get_active_profile")).midi_device_preference.routes[1].periodic_feedback,
          "periodic refresh saved for Pads",
        );
        await app.click("#midi-routes-cancel");
        // The first 10 s tick can coincide with startup. The following tick
        // is periodic only, before the final 30 s startup replay.
        const periodic = [];
        await eventually(
          async () => {
            periodic.push(...(await app.invoke("e2e_midi_output")).filter(([, ms]) => ms > 15000));
            return periodic.length >= 2;
          },
          "only the enabled route refreshes",
          22000,
        );
        assert.deepEqual(
          periodic.map(([, , m]) => m),
          b,
        );
        await app.invoke("stop_midi_route", { inputDeviceId: pads.input_device_id });
        await send(app, [scene]);
        // Changing the route set also restarts the live meter sampler.
        const remaining = await receive(app, a);
        for (const [, , bytes] of remaining) {
          assert.deepEqual(bytes, bytes[0] === 0xd0 ? a[0] : a[1]);
        }
      });
    },
  ],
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
