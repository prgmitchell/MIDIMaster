import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { eventually, pause } from "./desktop.mjs";
import {
  route,
  binding,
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

export const midiInput = [
  [
    "MIDI plugin button visuals, native press events and lights agree for explicit and legacy actions",
    async (app) => {
      const fixture = new URL("../fixtures/integration-buttons.json", import.meta.url);
      const examples = JSON.parse(await readFile(fixture, "utf8"));
      const bindings = examples.map(([target], index) => ({
        ...binding("plugin-" + index, 32 + index, "Note"),
        action: "Volume",
        targets: [target],
      }));
      await withSurface(app, { bindings }, async () => {
        await app.invoke("set_integration_connection_state", { integrationId: "obs", connected: true });
        const batches = await monitor(app, "integration_binding_triggered_batch");
        for (const [index, [, kind]] of examples.entries()) {
          const { id, control } = bindings[index];
          const row = `[data-binding-id='${id}'] .binding-button-value--${kind}`;
          await app.shown(row);
          await send(app, [note(control.controller, 127), note(control.controller, 0)]);
          const events = await batches(2);
          assert.deepEqual(
            events.map((e) => [e.binding_id, e.targets[0].button_action_kind, e.targets[0].button_event]),
            [
              [id, kind, "press"],
              [id, kind, "release"],
            ],
          );
          await output(app);
          // A plugin reports a true state while the physical button is up.
          await app.invoke("set_binding_feedback", {
            bindingId: id,
            inputValue: 0,
            value: 1,
            forceHardwareFeedback: true,
          });
          const latched = kind === "stateful";
          await receive(app, [note(control.controller, latched ? 127 : 0)]);
          await eventually(
            async () => (await app.query(row, "e.classList.contains('is-active')")) === latched,
            "rendered button follows its action kind",
          );
        }
      });
    },
  ],
  [
    "MIDI faders accept the first zero and adjacent endpoint but suppress repeats and jitter",
    async (app) => {
      await withSurface(app, { bindings: [binding("fader", 1), binding("low", 2)] }, async () => {
        const events = await monitor(app);
        await send(app, [cc(1, 0), cc(1, 0), cc(2, 1), cc(2, 0)]);
        const first = await events(4);
        assert.deepEqual(
          first.map((e) => !!e.mapped),
          [true, false, true, true],
        );
        await pause(150);
        await send(app, [cc(2, 1)]);
        assert.equal((await events(1))[0].mapped, undefined);
        const { synthetic_targets: targets, action_outcomes } = await snapshot(app);
        assert.equal(action_outcomes.applied, 3);
        assert.deepEqual(
          targets.map((t) => [t.binding_id, t.value]),
          [
            ["fader", 0],
            ["low", 0],
          ],
        );
      });
    },
  ],
  [
    "MIDI encoder turns survive mixed fader traffic and auto-detect all three relative formats",
    async (app) => {
      const encoders = [1, 2, 3].map((n) => ({
        ...binding("encoder-" + n, n),
        device_id: "midi:7",
        mode: "Relative",
        relative_format: "Auto",
      }));
      const fader = { ...binding("position", 4), device_id: "midi:7" };
      await withSurface(app, { bindings: [...encoders, fader] }, async () => {
        const events = await monitor(app);
        for (const encoder of encoders) await feedback(app, encoder.id, 0.5);
        await send(app, [
          cc(1, 1),
          cc(4, 42),
          cc(1, 1),
          cc(4, 49),
          cc(1, 127),
          cc(1, 127),
          cc(2, 1),
          cc(2, 65),
          cc(3, 64),
          cc(3, 65),
          cc(3, 63),
        ]);
        const received = await events(10);
        assert.deepEqual(
          received.slice(0, 5).map((e) => e.value),
          [1, 1, 49, 127, 127],
        );
        const steps = (n) =>
          received
            .filter((e) => e.controller === n && e.mapped)
            .map((e) => Math.round(e.mapped.position * 100));
        assert.deepEqual(steps(1), [52, 54, 52, 50]);
        assert.deepEqual(steps(2), [52, 50]);
        assert.deepEqual(steps(3), [52, 50]);
        assert.equal(steps(4).at(-1), 39);
        const { synthetic_targets, queue } = await snapshot(app);
        assert.equal(queue.dropped, 0);
        assert.equal(queue.coalesced, 1);
        assert.deepEqual(
          synthetic_targets.map((t) => Math.round(t.value * 100)),
          [50, 50, 50, 39],
        );
        await eventually(
          () =>
            app.query(
              "[data-binding-id='encoder-1'] .binding-volume-slider",
              "Number(e.value) === 0.5 && Number(e.dataset.lastMidiUpdate) > 0",
            ),
          "encoder position in the window",
        );
      });
    },
  ],
  [
    "MIDI buttons and mute modifiers preserve nonstandard press velocities, repeats and release edges",
    async (app) => {
      const mute = {
        device_id: route.input_device_id,
        channel: 0,
        controller: 2,
        msg_type: "ControlChange",
      };
      const owner = { ...binding("fader", 1), mute_control: mute };
      const button = {
        ...binding("tap", 3, "Note"),
        control: { channel: 0, controller: 3, msg_type: "ControlChange" },
      };
      await withSurface(app, { bindings: [owner, button] }, async () => {
        const events = await monitor(app);
        const bytes = [64, 0, 64].flatMap((v) => [cc(2, v), cc(3, v)]);
        await send(app, bytes);
        const received = await events(6);
        assert.deepEqual(
          received.map((e) => cc(e.controller, e.value)),
          bytes,
        );
        assert.deepEqual(
          received.filter((e) => e.mapped).map((e) => e.mapped.toggle),
          [true, null, false],
        );
        const { action_outcomes, queue } = await snapshot(app);
        assert.equal(queue.coalesced, 0);
        assert.equal(action_outcomes.applied, 4);
        assert.deepEqual(
          (await output(app)).filter((bytes) => bytes[1] === 2),
          [cc(2, 127), cc(2, 0)],
        );
      });
    },
  ],
  [
    "MIDI taps release during debounce and a re-press cancels the old LED retry",
    async (app) => {
      const fast = {
        ...binding("fast", 8, "Note"),
        action: "SetMainOutputDevice",
        button_light_behavior: "Pressed",
      };
      const slow = { ...fast, id: "slow", control: { ...fast.control, controller: 9 }, debounce_ms: 1000 };
      await withSurface(app, { bindings: [fast, slow] }, async () => {
        const events = await monitor(app);
        await output(app);
        await send(app, [note(9, 127), note(9, 127), note(9, 0), note(8, 127), note(8, 0), note(8, 127)]);
        const received = await events(6);
        assert.deepEqual(
          received.map((e) => !!e.mapped),
          [true, false, true, true, true, true],
        );
        await pause(240);
        const lights = await output(app);
        assert.deepEqual(
          lights.filter((m) => m[1] === 9).map((m) => m[2]),
          [127, 0],
        );
        const activity = lights.filter((m) => m[1] === 8).map((m) => m[2]);
        assert.deepEqual(activity.slice(0, 3), [127, 0, 127]);
        assert.ok(activity.length >= 5 && activity.slice(3).every((v) => v === 127));
        await send(app, [note(8, 0)]);
        await receive(app, [note(8, 0)]);
        await pause(230);
        assert.ok((await output(app)).every((m) => m[2] === 0));
      });
    },
  ],
  [
    "MIDI profile activation clears held input edges and pending light retries",
    async (app) => {
      const latch = { ...binding("latch", 6, "Note"), mute_behavior: "SetFromValue" };
      const hold = {
        ...binding("hold", 7, "Note"),
        action: "SetMainOutputDevice",
        button_light_behavior: "Pressed",
      };
      await withSurface(app, { bindings: [latch, hold] }, async () => {
        const events = await monitor(app);
        await send(app, [note(6, 127), note(6, 127), note(7, 127)]);
        const received = await events(3);
        assert.deepEqual(
          received.map((e) => e.mapped.toggle),
          [true, null, null],
        );
        await receive(app, [note(7, 127)]);
        const profile = await app.invoke("get_active_profile");
        await app.invoke("save_profile", { profile: { ...profile, name: "Next", bindings: [latch] } });
        await app.invoke("load_profile", { name: "Next" });
        await output(app);
        await send(app, [note(6, 127)]);
        const [press] = await events(1);
        assert.equal(press.mapped.profile, "Next");
        assert.equal(press.mapped.toggle, true);
        await pause(220);
        assert.ok((await output(app)).every((m) => m[1] !== 7));
      });
    },
  ],
];
