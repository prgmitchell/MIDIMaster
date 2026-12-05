export function connectionHeader(name, icon, { alt = name, statusRole = "text", status = "Not connected" } = {}) {
  return `<div class="connection-item-header">
    <div class="connection-info">
      <img src="${icon || ""}" alt="${alt}" class="connection-icon" />
      <span class="connection-name">${name}</span>
    </div>
    <div class="connection-status">
      <span class="connection-status-dot" data-role="dot"></span>
      <span data-role="${statusRole}">${status}</span>
    </div>
  </div>`;
}

export function connectionFooter(pluginId) {
  return `<div class="connection-footer">
    <button type="button" class="connection-button" data-role="connect">Connect</button>
    <div class="connection-row checkbox-row">
      <input type="checkbox" data-role="auto" id="${pluginId}-auto-connect" />
      <label for="${pluginId}-auto-connect">Auto connect</label>
    </div>
  </div>`;
}

export function bindConnectionElements(ui, roles, container = null) {
  for (const [name, role] of Object.entries(roles)) {
    ui[name] = container?.querySelector(`[data-role="${role}"]`) ?? null;
  }
}

export function renderConnectButton(button, connected, connecting) {
  if (!button) return;
  button.disabled = connecting;
  button.classList.toggle("disabled", connecting);
  button.classList.toggle("danger", !connecting && Boolean(connected));
  button.textContent = connecting ? "Connecting..." : connected ? "Disconnect" : "Connect";
}

export function renderConnectionStatus(ui, connected, detail, connecting, disconnectedByUser) {
  if (ui.statusText) ui.statusText.textContent = detail || (connected ? "Connected" : "Not connected");
  ui.statusDot?.classList.toggle("connected", Boolean(connected));
  ui.statusDot?.classList.toggle("connecting", !connected && connecting);
  ui.statusDot?.classList.toggle("error", !connected && !connecting && !disconnectedByUser);
  renderConnectButton(ui.connectBtn, connected, connecting);
}
