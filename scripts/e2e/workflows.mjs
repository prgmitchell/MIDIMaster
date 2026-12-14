import assert from "node:assert/strict";
import { fromOsdSettings } from "../../src/core/osd_settings.js";
import { eventually } from "./desktop.mjs";
import { midiCollectionExpression } from "../perf/lib/midi-collection.mjs";
import { validateMidiResult } from "../perf/lib/midi-validation.mjs";
import { faderDetails } from "./details.mjs";

const binding = (id) => `[data-binding-id='perf-binding-${id}']`;
async function configure(app, id) {
  await app.click(
    `${binding(id)} .binding-actions .binding-action:not(.delete)`,
  );
  await app.shown("#binding-config-panel");
}

export const workflows = [
  [
    "volume faders show the OSD after idle without taking focus",
    async (app) => {
      const settings = fromOsdSettings(await app.invoke("get_osd_settings"));
      const osdVisible = () =>
        app.invoke("plugin:window|is_visible", { label: "osd" });
      try {
        await app.invoke("update_osd_settings", { ...settings, enabled: true });
        for (let cycle = 0; cycle < 2; cycle++) {
          await eventually(async () => !(await osdVisible()), "OSD hidden");
          await app.invoke("perf_audit_inject_midi", {
            messageCount: 3,
            ratePerSecond: 30,
            controlCount: 1,
            messageKind: "continuous",
          });
          await eventually(osdVisible, "volume OSD shown");
          assert.equal(
            await app.invoke("plugin:window|is_always_on_top", { label: "osd" }),
            true,
          );
          assert.equal(
            await app.invoke("plugin:window|is_focused", { label: "osd" }),
            false,
            "volume OSD took focus",
          );
        }
      } finally {
        await app.invoke("update_osd_settings", settings);
      }
    },
  ],
  [
    "MIDI bursts reach native actions and visible values without dropped events",
    async (app) => {
      for (const messageKind of ["continuous", "button", "action"]) {
        const result = await app.eval(
          midiCollectionExpression({
            messageCount: 300,
            ratePerSecond: 500,
            controlCount: 6,
            messageKind,
          }),
        );
        validateMidiResult(result, {
          requireRenderer: messageKind === "continuous",
        });
        assert.equal(result.snapshot.queue.dropped, 0);
        assert.equal(result.snapshot.dispatched_value.mismatches, 0);
        assert.ok(
          result.snapshot.native_action.p95_us < 1_000_000,
          "MIDI p95 below one second in debug builds",
        );
        await app.json(`midi-${messageKind}.json`, result);
      }
    },
  ],
  [
    "a scrolled binding opens its mode menu repeatedly and saves the selected mode",
    async (app) => {
      const dropdown = `#bindings .binding-item${binding(49)} .mode-dropdown`;
      const trigger = `${dropdown} .target-button`;
      const menu = `${dropdown}.open .target-menu`;
      await app.click(trigger);
      await app.shown(menu);
      await app.click(trigger);
      await app.hidden(menu);
      for (const [option, mode] of [[2, "Relative"], [1, "Absolute"]]) {
        await app.click(trigger);
        await app.shown(menu);
        assert.equal(await app.query(menu, "e.children.length"), 4);
        await app.click(`${menu} .target-option:nth-child(${option})`);
        await eventually(
          async () =>
            (await app.invoke("get_active_profile")).bindings.find(
              (row) => row.id === "perf-binding-49",
            )?.mode === mode,
          `saved ${mode} mode`,
        );
      }
    },
  ],
  [
    "fader curves and feedback controls save real binding configuration",
    async (app) => {
      await configure(app, 1);
      await app.click('[data-curve="Exponential"]');
      await app.click("#binding-config-save");
      await app.hidden("#binding-config-panel");
      await eventually(
        async () =>
          (await app.invoke("get_active_profile")).bindings.find(
            (b) => b.id === "perf-binding-1",
          ).fader_curve === "Exponential",
        "curve saved",
      );
      await configure(app, 1);
      assert.equal(
        await app.query(
          '[data-curve="Exponential"]',
          "e.getAttribute('aria-selected')",
        ),
        "true",
      );
      await app.click('[data-curve="Linear"]');
      await app.click("#binding-config-save");
      await app.hidden("#binding-config-panel");
    },
  ],
  [
    "MIDI route drafts can be cancelled without changing saved routing",
    async (app) => {
      const before = (await app.invoke("get_active_profile"))
        .midi_device_preference;
      await app.click(".midi-routes-button");
      await app.shown(".midi-routes-popover");
      await app.click("#midi-routes-add");
      await app.click("#midi-routes-cancel");
      await app.hidden(".midi-routes-popover");
      assert.deepEqual(
        (await app.invoke("get_active_profile")).midi_device_preference,
        before,
      );
    },
  ],
  ...faderDetails,
  [
    "profile creation escapes user text and persists independently",
    async (app) => {
      await app.click("#profile-toggle");
      await app.fill("#profile-list .create input", "E2E <b>profile</b>");
      await app.click("#profile-list .create button");
      await eventually(
        async () =>
          (await app.invoke("get_active_profile")).name ===
          "E2E <b>profile</b>",
        "created profile",
      );
      assert.equal(
        await app.query("#profile-current", "e.querySelector('b')"),
        null,
      );
      assert.ok(
        (await app.invoke("list_profiles")).some(
          (p) => p.name === "E2E <b>profile</b>",
        ),
      );
      await app.hidden("#profile-list");
      await app.click("#profile-toggle");
      await app.click(
        "#profile-list [data-profile-name='Performance Default'] > button:first-child",
      );
      await eventually(
        async () =>
          (await app.invoke("get_active_profile")).name ===
          "Performance Default",
        "return to original profile",
      );
      await app.hidden("#profile-list");
    },
  ],
  [
    "duplicate profile creation preserves saved bindings in the UI and native store",
    async (app) => {
      const before = await app.invoke("get_active_profile");
      assert.ok(before.bindings.length > 0);
      await assert.rejects(app.invoke("save_profile", {
        profile: { ...before, bindings: [] },
        activate: false,
        createOnly: true,
      }), /already exists/);
      await app.click("#profile-toggle");
      await app.fill("#profile-list .create input", before.name);
      await app.click("#profile-list .create button");
      await app.shown("#alert-overlay");
      assert.equal(await app.query("#alert-title", "e.textContent"), "Profile Already Exists");
      await app.click("#alert-close");
      await app.hidden("#alert-overlay");
      assert.deepEqual((await app.invoke("get_active_profile")).bindings, before.bindings);
      if (await app.visible("#profile-list")) await app.click("#profile-toggle");
    },
  ],
  [
    "general settings and locale changes reach native storage and survive reload",
    async (app) => {
      await app.click("[data-page='settings']");
      await app.shown("#settings-panel");
      const before = (await app.invoke("get_app_settings")).minimize_to_tray;
      await app.click("#minimize-to-tray + span");
      await eventually(
        async () =>
          (await app.invoke("get_app_settings")).minimize_to_tray === !before,
        "tray preference",
      );
      await app.select("#language-select", "de");
      await eventually(
        () => app.eval("document.documentElement.lang === 'de'"),
        "German translation",
      );
      assert.equal((await app.invoke("get_app_settings")).language, "de");
      await app.select("#language-select", "en");
      await eventually(
        () => app.eval("document.documentElement.lang === 'en'"),
        "English translation",
      );
    },
  ],
  [
    "appearance presets and OSD preferences persist",
    async (app) => {
      await app.click("[data-settings-section='appearance']");
      await app.click("[data-appearance-preset='light']");
      await eventually(
        async () =>
          (await app.invoke("get_app_settings")).appearance.active_theme_id ===
          "light",
        "light appearance",
      );
      await app.click("[data-settings-section='osd']");
      const before = (await app.invoke("get_osd_settings")).enabled;
      await app.click("#osd-enabled + span");
      await eventually(
        async () => (await app.invoke("get_osd_settings")).enabled === !before,
        "OSD preference",
      );
      await app.click("#osd-enabled + span");
    },
  ],
  [
    "virtual audio status renders native installation state",
    async (app) => {
      await app.click("[data-settings-section='virtual-audio']");
      await app.shown("#virtual-audio-panel");
      await eventually(
        () =>
          app.query(
            "#virtual-audio-panel",
            "e.dataset.virtualAudioState !== 'loading'",
          ),
        "virtual audio state",
      );
      assert.ok(await app.invoke("get_virtual_audio_status"));
      // Track only intervals started by entering this section, leaving native audio untouched.
      const polling = await app.eval(`(() => {
        const { setInterval, clearInterval } = window;
        const timers = new Set();
        try {
          window.setInterval = (...args) => {
            const id = setInterval(...args);
            timers.add(id);
            return id;
          };
          window.clearInterval = id => { timers.delete(id); clearInterval(id); };
          document.querySelector("[data-settings-section='osd']").click();
          document.querySelector("[data-settings-section='virtual-audio']").click();
          const during = timers.size;
          document.querySelector("[data-page='bindings']").click();
          return [during, timers.size];
        } finally {
          Object.assign(window, { setInterval, clearInterval });
        }
      })()`);
      assert.deepEqual(polling, [1, 0]);
    },
  ],
  [
    "one Plugins navigation runs one panel loading cycle",
    async (app) => {
      // Start with an empty browser catalog cache, independent of earlier tests.
      await app.stop();
      await app.start();
      await eventually(
        () => app.eval("window.__MIDIMASTER_PERF__.snapshot().entries.some(e => e.name === 'background-init-complete')"),
        "background initialization",
      );
      const catalogLoads = () => app.eval(
        "window.__MIDIMASTER_PERF__.snapshot().entries.filter(e => e.kind === 'ipc' && e.name === 'fetch_store_catalog').length",
      );
      assert.equal(await catalogLoads(), 0, "startup loaded the hidden Plugins catalog");
      const transitions = await app.eval(`(async () => {
        const panel = document.querySelector("#connections-panel");
        const changes = [];
        const observer = new MutationObserver(records => changes.push(...records.map(r => r.oldValue)));
        observer.observe(panel, { attributeFilter: ["aria-busy"], attributeOldValue: true });
        try {
          document.querySelector("[data-page='plugins']").click();
          for (let i = 0; i < 240 && (!changes.length || panel.inert); i++) {
            await new Promise(requestAnimationFrame);
          }
          return changes;
        } finally { observer.disconnect(); }
      })()`);
      assert.deepEqual(transitions, [null, "true"]);
      assert.equal(await catalogLoads(), 1, "first Plugins navigation should load the catalog once");
      await app.click("[data-page='bindings']");
    },
  ],
  [
    "bundled plugins can be disabled and re-enabled through the UI",
    async (app) => {
      await app.click("[data-page='plugins']");
      await app.shown(".connection-tab.active .plugins-browser");
      for (const id of ["obs", "hue", "wavelink", "voicemeeter", "fxsound"]) {
        await app.fill(
          ".connection-tab.active .plugins-browser [data-role='search']",
          id,
        );
        await eventually(
          () =>
            app.eval(
              `document.querySelectorAll('.connection-tab.active .plugins-browser-card').length === 1 && document.querySelector('.connection-tab.active .plugins-browser-card').textContent.toLowerCase().includes(${JSON.stringify(id)})`,
            ),
          `plugin ${id}`,
        );
        await eventually(
          () =>
            app.query(
              ".connection-tab.active .plugins-browser-card .plugins-toggle input",
              "e && !e.disabled && e.checked",
            ),
          `${id} toggle ready`,
        );
        await app.click(
          ".connection-tab.active .plugins-browser-card .plugins-toggle",
        );
        await eventually(
          async () =>
            !(await app.invoke("list_plugins")).find((p) => p.id === id)
              .enabled,
          `${id} disabled`,
        );
        await app.fill(
          ".connection-tab.active .plugins-browser [data-role='search']",
          id,
        );
        await eventually(
          () =>
            app.query(
              ".connection-tab.active .plugins-browser-card .plugins-toggle input",
              "e && !e.disabled && !e.checked",
            ),
          `${id} reload completed`,
        );
        await app.click(
          ".connection-tab.active .plugins-browser-card .plugins-toggle",
        );
        await eventually(
          async () =>
            (await app.invoke("list_plugins")).find((p) => p.id === id).enabled,
          `${id} enabled`,
        );
      }
      await app.fill(
        ".connection-tab.active .plugins-browser [data-role='search']",
        "",
      );
      await app.click("[data-page='bindings']");
    },
  ],
];
