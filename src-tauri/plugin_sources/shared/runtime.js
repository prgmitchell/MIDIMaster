export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function clamp01(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

export async function readPluginIcon(ctx, path, mime) {
  try {
    return await ctx.assets?.readDataUrl?.(path, mime);
  } catch {
    return null;
  }
}

export function watchProfileSettings(ctx, state, apply) {
  try {
    apply(ctx.profile?.get?.());
    ctx.profile?.onChanged?.((event) => {
      if (!state.disposed) apply(event?.settings || event);
    });
  } catch {
    // Profile support is optional.
  }
}

export function applyAutoConnectSetting(settings, state, input, connected, resetBackoff) {
  const enabled = settings && typeof settings === "object" && "auto_connect" in settings
    ? Boolean(settings.auto_connect)
    : true;
  state.autoConnect = enabled;
  if (input) input.checked = enabled;
  if (!enabled) {
    state.manualConnectRequested = false;
    state.disconnectedByUser = true;
  } else if (!connected && !state.connecting) {
    state.manualConnectRequested = true;
    state.disconnectedByUser = false;
    resetBackoff();
  }
}

/** Shared retry scheduling; each protocol owns its connection and failure handling. */
export function createReconnectController({
  state,
  initialDelay = 1000,
  maximumDelay = 15000,
  idleDelay = 5000,
  hasConnection,
  connect,
  onFailure = () => {},
}) {
  const reset = () => {
    state.reconnectDelayMs = initialDelay;
  };
  const grow = () => {
    state.reconnectDelayMs = Math.min(maximumDelay, state.reconnectDelayMs * 2);
  };
  async function run() {
    while (!state.disposed) {
      let delay = idleDelay;
      if (
        !hasConnection() &&
        !state.connecting &&
        !state.disconnectedByUser &&
        (state.autoConnect || state.manualConnectRequested)
      ) {
        try {
          const connected = await connect();
          if (connected || hasConnection()) reset();
          else grow();
        } catch {
          if (state.disposed) return;
          state.connecting = false;
          onFailure();
          grow();
        }
        delay = state.reconnectDelayMs;
      } else {
        reset();
      }
      await sleep(delay);
    }
  }
  reset();
  return { reset, grow, run };
}

export function bindAutoConnectPreference(input, profile, applyProfileSettings) {
  applyProfileSettings(profile?.get?.());
  input?.addEventListener("change", async () => {
    const auto_connect = input.checked;
    applyProfileSettings({ auto_connect });
    try {
      await profile?.set?.({ ...profile.get?.(), auto_connect });
    } catch (error) {
      console.error("Failed to save auto-connect preference:", error);
    }
  });
}

export function readBindings(ctx) {
  try {
    const all = ctx.bindings?.getAll?.();
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

export function createVolumeFlush(state, flushWrites, integrationName) {
  return async () => {
    const deadline = Date.now() + 2000;
    while (state.volumeFlushInFlight) {
      if (Date.now() >= deadline) throw new Error(integrationName + " volume writes are still pending");
      await sleep(5);
    }
    await flushWrites();
  };
}

export function buttonEvent(payload, entry = null) {
  const explicit = String(entry?.button_event || payload?.button_event || "").toLowerCase();
  if (explicit === "press" || explicit === "release") return explicit;
  if (payload?.momentary_trigger === false) return "release";
  if (payload?.momentary_trigger === true) return "press";
  return clamp01(payload?.value) > 0 ? "press" : "release";
}

export function scheduleOnce(state, timer, delay, run) {
  if (state[timer]) return;
  state[timer] = setTimeout(() => {
    state[timer] = null;
    run();
  }, delay);
}

export function clearTimers(state, timers) {
  for (const timer of timers) {
    if (state[timer]) {
      clearTimeout(state[timer]);
      state[timer] = null;
    }
  }
}
