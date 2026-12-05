import { connectionHeader, bindConnectionElements } from "../../../plugin_sources/shared/connection_ui.js";
import { ui, setStatus, lastStatus } from "./protocol.js";

/** connection tab workflow. */
const elementRoles = {
  statusText: "text",
  statusDot: "dot",
  autoConnectInput: "auto",
  bridgeIpInput: "bridge-ip",
  bridgeSetupSection: "bridge-setup-section",
  manualIpRow: "manual-ip-row",
  modeTabsRow: "mode-tabs-row",
  modeDiscoveryBtn: "mode-discovery",
  modeManualBtn: "mode-manual",
  bridgeList: "bridge-list",
  discoveryState: "discovery-state",
  discoverySection: "discovery-section",
  refreshBtn: "refresh",
  pairedSummarySection: "paired-summary",
  pairedSummaryText: "paired-summary-text",
  pairActionBtn: "pair-action",
};

export function registerConnectionTab({
  discovery,
  pairing,
  closePairPanel,
  ctx,
  ensurePairPanel,
  iconDataUrl,
  state,
}) {
  ctx.connections?.registerTab?.({
    id: "hue",
    name: "Philips Hue",
    icon_data: iconDataUrl || null,
    order: 30,
    mount: (container) => {
      container.innerHTML = `
        ${connectionHeader("Philips Hue", iconDataUrl)}
        <div class="connection-content-wrapper" style="flex-direction:column;gap:12px;">
          <div data-role="bridge-setup-section" class="hue-setup-card" style="padding:10px 12px;">
            <div class="connection-row" data-role="mode-tabs-row" style="margin:0 0 10px 0;">
              <div class="hue-tab-strip">
                <button type="button" class="hue-mode-btn" data-role="mode-discovery">Bridge Discovery</button>
                <button type="button" class="hue-mode-btn" data-role="mode-manual">Manual IP</button>
              </div>
            </div>
            <div class="connection-row" data-role="discovery-section" style="margin-top:0;">
              <div class="hue-discovery-heading">
                <label style="margin:0;">Discovered Bridges</label>
              </div>
              <div class="hue-discovery-field-row">
                <div data-role="bridge-list" class="plugins-manager-list" style="max-height:130px;overflow:auto;"></div>
                <button type="button" class="hue-refresh-btn" data-role="refresh">Refresh</button>
              </div>
              <div data-role="discovery-state" class="plugins-store-status" style="margin-top:6px;"></div>
            </div>
            <div class="connection-row" data-role="manual-ip-row" style="display:none;margin-top:0;">
              <label>Manual Bridge IP</label>
              <input data-role="bridge-ip" type="text" placeholder="192.168.1.20" style="max-width:320px;" />
            </div>
          </div>
          <div data-role="paired-summary" class="hue-setup-card hue-paired-summary" style="display:none;padding:10px 12px;">
            <div class="hue-summary-heading">Bridge Setup</div>
            <div data-role="paired-summary-text" class="hue-summary-text">Paired with bridge.</div>
          </div>
        </div>
        <div class="hue-actions" style="display:grid;grid-template-columns:minmax(220px,1fr) auto;gap:8px;align-items:center;margin-top:10px;">
          <button type="button" class="connection-button" data-role="pair-action" style="min-width:0;width:100%;margin-top:0;padding:10px 12px;">Start pairing</button>
          <div class="connection-row checkbox-row" style="justify-content:flex-end;margin-top:0;">
            <input type="checkbox" data-role="auto" id="hue-auto-connect" />
            <label for="hue-auto-connect">Auto connect</label>
          </div>
        </div>
      `;

      bindConnectionElements(ui, elementRoles, container);
      ui.invalidateBindingsUI = ctx.app?.invalidateBindingsUI;

      discovery.applyProfileSettings(ctx.profile?.get?.());

      const pairPanel = ensurePairPanel();
      pairPanel.querySelector('[data-role="cancel"]').onclick = pairing.cancelPairing;
      pairPanel.querySelector('[data-role="close"]').onclick = pairing.cancelPairing;
      pairPanel.onclick = event => {
        if (event.target === pairPanel) pairing.cancelPairing();
      };

      if (ui.bridgeIpInput) {
        ui.bridgeIpInput.addEventListener("change", async () => {
          const next = String(ui.bridgeIpInput.value || "").trim();
          state.selectedBridgeIp = next;
          await discovery.persistProfilePatch({ bridge_ip: next });
          discovery.renderBridgeList();
        });
      }

      ui.modeDiscoveryBtn?.addEventListener("click", () => discovery.setBridgeInputMode("discovery"));
      ui.modeManualBtn?.addEventListener("click", () => discovery.setBridgeInputMode("manual"));

      if (ui.autoConnectInput) {
        ui.autoConnectInput.addEventListener("change", async () => {
          const next = Boolean(ui.autoConnectInput.checked);
          await discovery.persistProfilePatch({ auto_connect: next });
        });
      }

      if (ui.refreshBtn) {
        ui.refreshBtn.addEventListener("click", async () => {
          await pairing.discoverBridges();
        });
      }

      if (ui.pairActionBtn) {
        ui.pairActionBtn.addEventListener("click", async () => {
          if (state.username) {
            await pairing.unpairBridge();
            return;
          }
          await pairing.startPairing();
        });
      }

      discovery.renderPairActionButton();
      discovery.renderPairedUiState();
      discovery.renderDiscoveryState();
      discovery.renderBridgeList();
      discovery.renderBridgeInputMode();

      if (!state.hasAutoDiscovered) {
        state.hasAutoDiscovered = true;
        pairing.discoverBridges({ silent: true }).catch(() => {});
      }

      setStatus(lastStatus.connected, lastStatus.detail, {
        connecting: lastStatus.connecting,
        disconnectedByUser: state.disconnectedByUser,
      });
    },
    unmount: () => {
      bindConnectionElements(ui, elementRoles);
      pairing.cancelPairing();
      closePairPanel();
    },
  });
}
