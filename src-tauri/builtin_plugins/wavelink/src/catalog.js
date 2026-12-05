import { createTargetCatalog } from "../../../plugin_sources/shared/catalog.js";
import {
  lastStatus,
  createMainOutputCycleOption,
  validOutputDevices,
  outputDeviceId,
  outputDeviceName,
  outputId,
} from "./protocol.js";

export function createWaveLinkCatalog(state, icon, getChannelEffects) {
  const { option, sections } = createTargetCatalog("wavelink", icon);
  return ({ controlType, nav } = {}) => {
    if (!state.wsId || !lastStatus.connected) return [];
    const isButton = controlType === "button";
    if (!isButton && nav?.section === "soundboards") return [];
    const rows = (items) => (Array.isArray(items) ? items : []);
    const levels = () => {
      const options = [];
      const mixes = rows(state.mixes);
      for (const mix of mixes) {
        if (!mix?.id) continue;
        const id = String(mix.id),
          name = String(mix.name || mix.id);
        options.push(option(mix.name ? name : `Mix ${id}`, "mix", { mixer_id: id, mix_name: name }));
      }
      for (const ch of rows(state.channels)) {
        if (!ch?.id) continue;
        const identifier = String(ch.id),
          channel_name = String(ch.name || ch.id);
        options.push(
          option(ch.name ? channel_name : `Channel ${identifier}`, "channel", { identifier, channel_name }),
        );
        for (const entry of rows(ch.mixes)) {
          if (!entry?.id) continue;
          const mixer_id = String(entry.id);
          const mix = mixes.find((m) => m && String(m.id) === mixer_id);
          const mix_name = String(mix?.name || entry.id);
          options.push(
            option(`${channel_name} (${mix_name})`, "channel_mix", {
              identifier,
              mixer_id,
              channel_name,
              mix_name,
            }),
          );
        }
      }
      return options;
    };
    const effects = () => {
      const options = [];
      if (!isButton) return options;
      for (const ch of rows(state.channels)) {
        if (!ch?.id) continue;
        const identifier = String(ch.id),
          channel_name = String(ch.name || ch.id);
        for (const effect of getChannelEffects(ch)) {
          options.push(
            option(
              `${channel_name}: ${effect.name}`,
              "channel_effect",
              {
                identifier,
                channel_name,
                effect_id: String(effect.id),
                effect_name: String(effect.name),
                collection_field: effect.collection_field,
                enabled_key: effect.enabled_key,
                enabled_inverted: Boolean(effect.enabled_inverted),
              },
              [{ label: "Toggle Effect", value: "ToggleEffect", behavior: "stateful" }],
            ),
          );
        }
      }
      return options;
    };
    const outputs = () => {
      const devices = state.outputDevicesState.outputDevices;
      if (!isButton || !Array.isArray(devices)) return [];
      const cycle = createMainOutputCycleOption(devices, icon);
      const options = cycle ? [cycle] : [];
      for (const device of validOutputDevices(devices)) {
        const id = outputDeviceId(device),
          name = outputDeviceName(device);
        options.push(
          option(
            `Main Output: ${name}`,
            "main_output_device",
            {
              output_device_id: id,
              output_id: outputId(device) || id,
              output_device_name: name,
              device_type: String(device.deviceType || device.type || ""),
            },
            [{ label: "Set Main Output", value: "SetMainOutputDevice", behavior: "momentary" }],
          ),
        );
      }
      return options;
    };
    return sections(
      [
        {
          key: "levels",
          label: "Levels",
          description: "Channels, mixes, and channel-in-mix levels.",
          empty: "No Wave Link level targets exposed",
          options: levels,
        },
        {
          key: "effects",
          label: "Effects",
          description: "Channel audio effects.",
          empty: "No Wave Link effects exposed",
          options: effects,
          show: isButton,
        },
        {
          key: "soundboards",
          label: "Soundboards",
          description: "Trigger an individual Wave Link sound.",
          empty: "No sounds in Wave Link",
          show: isButton && state.sounds.size > 0,
          options: () => Array.from(state.sounds, ([id, label]) =>
            option(label, "sound", { sound_id: id, label, action_kind: "momentary" }, [
              { label: "Play Sound", value: "Volume", behavior: "momentary" },
            ]),
          ),
        },
        {
          key: "outputs",
          label: "Output Devices",
          description: "Set the Wave Link main output device.",
          empty: "No Wave Link output devices exposed",
          options: outputs,
          show: isButton,
        },
      ],
      String(nav?.section || ""),
    );
  };
}
