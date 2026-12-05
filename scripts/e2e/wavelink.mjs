import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { eventually } from "./desktop.mjs";

export async function waveLinkSoundboards(app) {
  const original = await app.invoke("get_active_profile");
  const directory = join(
    app.root,
    "Local/Packages/Elgato.WaveLink_g54w8ztgkx496/LocalState",
  );
  const portFile = join(directory, "ws-info.json");
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  let mixer;
  let sounds = [];
  const played = [];
  server.on("connection", (socket) =>
    socket.on("message", (bytes) => {
      const { id, method, params } = JSON.parse(bytes);
      let result = {};
      if (method === "getApplicationInfo") {
        mixer = socket;
        result = { name: "Wave Link", version: "3.5" };
      }
      if (method === "getSounds") result = { sounds };
      if (method === "triggerSound") played.push(params.id);
      socket.send(JSON.stringify({ jsonrpc: "2.0", id, result }));
    }),
  );
  const labelSelector = "#target-panel-list .target-label-main";
  const clickOption = (label) => app.clickText(labelSelector, label);
  const openWaveLink = async () => {
    await app.click(
      "[data-binding-id='perf-binding-4'] .binding-target-dropdown > button > .caret",
    );
    await clickOption("Wave Link");
  };
  const labels = () =>
    app.eval(
      `Array.from(document.querySelectorAll(${JSON.stringify(labelSelector)}), e => e.textContent)`,
    );
  const announceSounds = () =>
    mixer.send(JSON.stringify({ jsonrpc: "2.0", method: "soundsChanged" }));
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(portFile, JSON.stringify({ port: server.address().port }));
    const button = original.bindings.find((b) => b.id === "perf-binding-4");
    await app.invoke("save_profile", {
      profile: {
        ...original,
        bindings: [{ ...button, target: "Unset", targets: [] }],
      },
    });
    await app.stop();
    await app.start("online");
    await eventually(
      () =>
        mixer &&
        app.eval(
          "window.__MIDIMASTER_PERF__.snapshot().entries.some(e => e.name === 'midi-ready')",
        ),
      "Wave Link connection and MIDI startup",
    );
    await openWaveLink();
    await eventually(
      async () => (await labels()).includes("Levels"),
      "connected Wave Link picker",
    );
    assert.ok(!(await labels()).includes("Soundboards"));

    // The artwork alone exceeds the general-purpose bridge's 1 MiB limit.
    const image = { imgData: "A".repeat(600_000) };
    sounds = [
      { id: "first", friendlyName: "One", image },
      { id: "second", friendlyName: "Two", image },
    ];
    announceSounds();
    await clickOption("Soundboards");
    assert.deepEqual(await labels(), ["One", "Two"]);
    await clickOption("Two");
    await clickOption("Play Sound");
    await app.hidden("#target-panel");
    await eventually(async () => {
      const [binding] = (await app.invoke("get_active_profile")).bindings;
      return binding.targets[0]?.Integration?.data?.sound_id === "second";
    }, "selected sound persisted");
    await app.invoke("perf_audit_inject_midi", {
      messageKind: "button",
      messageCount: 4,
      controlCount: 1,
      ratePerSecond: 10,
    });
    await eventually(
      () => played.length >= 2,
      "two MIDI presses played two sounds",
    );
    await openWaveLink();
    sounds = [];
    announceSounds();
    await eventually(async () => {
      const options = await labels();
      return options.includes("Levels") && !options.includes("Soundboards");
    }, "empty sound library hidden");
    assert.deepEqual(played, ["second", "second"]);
  } finally {
    await app.invoke("save_profile", { profile: original });
    await app.stop();
    for (const socket of server.clients) socket.terminate();
    await new Promise((resolve) => server.close(resolve));
    await unlink(portFile);
    await app.start();
  }
}
