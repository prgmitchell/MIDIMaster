import { connectionHeader, connectionFooter, bindConnectionElements } from "../../../plugin_sources/shared/connection_ui.js";
import { bindAutoConnectPreference } from "../../../plugin_sources/shared/runtime.js";
import { ui, setStatus, lastStatus } from "./protocol.js";

/** connection tab workflow. */
const elementRoles = {
  statusText: "text",
  statusDot: "dot",
  connectBtn: "connect",
  appInfoText: "app-info",
  autoConnectInput: "auto",
};

export function registerConnectionTab({
  applyProfileSettings,
  connection,
  ctx,
  iconDataUrl,
  resetDisconnectedFeedback,
  pendingVolumeWrites,
  state,
  feedback,
}) {
  ctx.connections?.registerTab?.({
    id: "wavelink",
    name: "Wave Link",
    icon_data: iconDataUrl || null,
    order: 20,
    mount: (container) => {
      container.innerHTML = `
        ${connectionHeader("Wave Link", iconDataUrl)}
        <div class="connection-content-wrapper">
          <div class="connection-description">
            <p>Control Elgato Wave Link inputs, outputs, and monitor mix directly from your MIDI device.</p>
            <p>Ensure Wave Link is running. Use auto connect to reconnect on startup.</p>
            <p data-role="app-info">Wave Link app info unavailable.</p>
          </div>
        </div>
        ${connectionFooter("wavelink")}
      `;
      bindConnectionElements(ui, elementRoles, container);
      ui.invalidateBindingsUI = ctx.app?.invalidateBindingsUI;
      feedback.updateAppInfoUi();

      bindAutoConnectPreference(ui.autoConnectInput, ctx.profile, applyProfileSettings);

      if (ui.connectBtn) {
        ui.connectBtn.addEventListener("click", () => {
          if (state.connecting) return;
          if (state.wsId) {
            state.disconnectedByUser = true;
            state.manualConnectRequested = false;
            try {
              ctx.ws?.close?.(state.wsId);
            } catch {}
            connection.clearPendingAppInfo(state.wsId);
            state.wsId = null;
            state.connectedPort = null;
            state.connecting = false;
            pendingVolumeWrites.clear();
            resetDisconnectedFeedback({ disconnectedByUser: true });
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

      setStatus(lastStatus.connected, lastStatus.detail, {
        connecting: lastStatus.connecting || state.connecting,
        disconnectedByUser: state.disconnectedByUser,
      });
    },
    unmount: () => {
      bindConnectionElements(ui, elementRoles);
    },
  });
}
