import { connectionHeader, connectionFooter, renderConnectButton } from "../../../plugin_sources/shared/connection_ui.js";
export function createConnectionTab({ ctx, state, runtime, icon }) {
  let root = null;
  const read = (role) => root?.querySelector(`[data-role="${role}"]`);

  function render() {
    if (!root) return;
    root.innerHTML = `
      ${connectionHeader("FxSound", icon, { statusRole: "status", status: "" })}
      <div class="connection-content-wrapper">
        <div class="connection-description">
          <p>Control FxSound EQ, effects, processing, and presets through your MIDI bindings.</p>
          <p>Ensure FxSound is running. Use auto connect to reconnect on startup.</p>
        </div>
      </div>
      ${connectionFooter("fxsound")}`;
    read("auto").checked = state.settings.auto_connect;
    read("auto").onchange = async (event) => {
      state.settings.auto_connect = event.target.checked;
      await ctx.profile.set({ ...ctx.profile.get(), ...state.settings });
      if (state.settings.auto_connect && !state.snapshot.connected)
        await runtime.connect();
    };
    read("connect").onclick = () =>
      state.snapshot.connected ? runtime.disconnect() : runtime.connect();
    update();
  }

  function update() {
    if (!root) return;
    const { snapshot } = state;
    read("status").textContent = state.connecting
      ? "Connecting..."
      : snapshot.detail;
    read("dot").classList.toggle("connected", snapshot.connected);
    read("dot").classList.toggle("connecting", Boolean(state.connecting));
    renderConnectButton(read("connect"), snapshot.connected, Boolean(state.connecting));
    read("auto").checked = state.settings.auto_connect;
  }

  ctx.connections.registerTab({
    id: "fxsound",
    name: "FxSound",
    icon_data: icon,
    order: 36,
    mount: (container) => {
      root = container;
      render();
    },
    unmount: () => {
      root = null;
    },
  });
  return { update, render };
}
