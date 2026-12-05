import { connectionHeader, connectionFooter, bindConnectionElements } from "../../../plugin_sources/shared/connection_ui.js";
import { bindAutoConnectPreference } from "../../../plugin_sources/shared/runtime.js";
import { ui, setStatus } from "./protocol.js";

/** connection tab workflow. */
const elementRoles = {
  statusText: "text",
  statusDot: "dot",
  hostInput: "host",
  portInput: "port",
  passwordInput: "password",
  connectBtn: "connect",
  autoConnectInput: "auto",
};

export function registerConnectionTab({
  applyProfileSettings,
  connection,
  ctx,
  iconDataUrl,
  queueDisconnectedFeedbackClear,
  state,
}) {
  ctx.connections?.registerTab?.({
    id: "obs",
    name: "OBS Studio",
    icon_data: iconDataUrl || null,
    order: 10,
    mount: (container) => {
      container.innerHTML = `
        ${connectionHeader("OBS Studio", iconDataUrl, { alt: "OBS" })}
        <div class="connection-content-wrapper">
          <div class="connection-grid">
            <div class="connection-row">
              <label>Host</label>
              <input data-role="host" type="text" placeholder="localhost" />
            </div>
            <div class="connection-row">
              <label>Password</label>
              <input data-role="password" type="password" placeholder="Optional" />
            </div>
            <div class="connection-row">
              <label>Port</label>
              <input data-role="port" type="number" value="4455" placeholder="4455" />
            </div>
          </div>
          <div class="connection-description">
            <p>Bind faders to OBS audio sources. Bind buttons to recording/stream actions, scene switching, and source visibility.</p>
          </div>
        </div>
        ${connectionFooter("obs")}
      `;

      bindConnectionElements(ui, elementRoles, container);

      connection.loadObsSettingsFromStorage();
      [ui.hostInput, ui.portInput, ui.passwordInput].forEach((el) => {
        el?.addEventListener("change", connection.saveObsSettingsToStorage);
        el?.addEventListener("input", connection.saveObsSettingsToStorage);
      });

      // Auto-connect (profile-scoped)
      bindAutoConnectPreference(ui.autoConnectInput, ctx.profile, applyProfileSettings);

      if (ui.connectBtn) {
        ui.connectBtn.addEventListener("click", () => {
          if (state.connecting) return;
          if (state.connected) {
            state.disconnectedByUser = true;
            state.manualConnectRequested = false;
            try {
              state.ws?.close();
            } catch {}
            state.ws = null;
            state.connected = false;
            state.connecting = false;
            setStatus(false, "Disconnected", { disconnectedByUser: true });
            queueDisconnectedFeedbackClear().catch(() => {});
            return;
          }

          state.disconnectedByUser = false;
          state.manualConnectRequested = true;
          connection.connectOnce().catch(() => {
            if (state.disposed) return;
            state.connecting = false;
            setStatus(false, "Not connected", { disconnectedByUser: state.disconnectedByUser });
          });
        });
      }

      // Apply current status
      setStatus(state.connected, state.connected ? "Connected" : "Not connected", {
        connecting: state.connecting,
        disconnectedByUser: state.disconnectedByUser,
      });
    },
    unmount: () => {
      bindConnectionElements(ui, elementRoles);
    },
  });
}
