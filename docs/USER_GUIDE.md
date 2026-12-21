# MIDIMaster User Guide

This guide explains how to set up MIDIMaster, create bindings, use Profiles, and manage integrations (plugins).

If you are a plugin author, see `docs/PLUGIN_DEVELOPER_GUIDE.md`.

## What MIDIMaster Does

MIDIMaster binds controls on your MIDI device (faders, knobs, buttons) to targets such as:

- `Master` volume
- `Focus` (the currently focused application/session)
- Per-application audio sessions
- Playback / recording devices
- Utility actions such as hotkeys, application launch, and AutoHotkey scripts
- Integrations provided by plugins (OBS Studio, Wave Link, Voicemeeter, Philips Hue, and third-party integrations)

When a target changes, MIDIMaster can send feedback back to your MIDI controller (for motorized faders, LEDs, etc.).

## First-Time Setup

### 1) Configure MIDI Routes

1. Open MIDIMaster.
2. The topbar shows the currently active MIDI input and output. If multiple routes are active, the first route is shown with a `+N` badge.
3. Open `MIDI Routes` from the route button beside the Output readout.
4. Add one or more routes. Each route pairs:
   - MIDI Input (the device you move)
   - MIDI Output (the device MIDIMaster sends feedback to)
5. Select `Apply Changes` to validate and activate the complete route set. Closing the popover or selecting `Cancel` discards uncommitted edits.

Notes:

- Every active MIDI input route requires an output device.
- Motorized faders and LEDs receive feedback through the output paired with the binding's input route.
- After an output connects, MIDIMaster resends the current positions and lights after about 2, 10, and 30 seconds. If the first control input arrives later, MIDIMaster refreshes that route once more. The control still performs its assigned action.
- **Refresh feedback every 10 s** is on by default. A controller that connects late can recover its positions and lights without a button press. To turn this off for a route, open **MIDI Routes**, click the clock and select **Apply Changes**. You can also choose **Resync feedback** for an immediate refresh.
- Updating to 4.9.18 turns refresh on once for existing routes, including those previously set to off. Importing an older profile does the same. MIDIMaster remembers any changes you make afterward.
- Duplicate input routes are prevented. Sharing one output is allowed and marked with a `Shared` badge.
- If a saved route is temporarily unavailable, other routes remain active and MIDIMaster retries the missing route automatically.
- Disable a route to disconnect that MIDI session while keeping it saved. `Disconnect All` disables all routes and stops MIDI until you re-enable a route.

### 2) Pick a Profile

Profiles store:

- Your bindings list and order
- OSD settings
- Plugin settings (for example, integration auto-connect)

The Profiles dropdown shows the active profile.

## Bindings

Each binding links one MIDI control to one or more targets (plus an action). There is no fixed limit on the number of targets per binding. Bindings are listed in the main table.

### Creating a Binding

1. Click `+ Create binding`.
2. Use MIDI learn (if enabled in your build) or manually choose a control.
3. Choose:
   - Target (Master / Focus / Application / Device / Integration)
   - Mode
   - Action (for button bindings)

### Reordering Bindings

You can drag bindings to reorder them. The order is saved to your profile.

### Modes

- `Absolute`:
  - Fader position maps directly to volume (0.0 to 1.0).
- `Relative`:
  - Control sends increments/decrements (useful for endless encoders).
  - Each step changes volume by two percentage points. For example, five steps up from 50% reach 60%.
  - If the audio target reports its current volume, the encoder starts from that level even when feedback output is disabled.

### Fader and Knob Feedback

`Feedback output` sets the ordinary feedback address. By default it follows the controlled value, with the fader curve applied. Pitch Bend always follows value to keep motorized faders aligned with volume.

`LED output`, below Live, defaults to **Use existing feedback** and **Follow Value**, preserving existing LED behavior. Its read-only Channel and Control mirror `Feedback output`; edit the address there. You can choose **Audio Reactive** to use that existing Note/CC output for metering, or **Always On** to keep it lit. Pitch Bend remains value-only and needs a separate LED output for these modes. If `Feedback output` is disabled, **Use existing feedback** leaves it disabled.

Choose **Automatic** to control a recognized LED mapping independently; Channel and Control are hidden. This supports X-TOUCH Mini standard-mode and X-TOUCH Mini/Extender Mackie-mode encoder rings, plus full-size X-TOUCH and Extender channel meters for Pitch Bend faders 1–8 in Mackie Control (MC) mode. The master fader has no associated meter. If no mapping is known, the help text says so and nothing is sent by the additional output. For other hardware, choose **Note** or **CC** and enter its separate LED address from the controller's MIDI documentation. The three modes are:

- **Follow Value**: display the controlled parameter's value.
- **Audio Reactive**: display the loudest available audio target, with immediate attack and a fixed 160 ms fade to silence. Audio level bypasses the fader curve.
- **Always On**: keep the LED lit at full brightness regardless of the controlled value or audio activity. The LED is cleared when its output or binding is removed or MIDIMaster exits.

Profiles saved with Always On remain readable by 4.9.10. That version uses Follow Value for these outputs; the Always On settings are preserved and restored when you return to a version that supports them.

An additional LED output can operate independently of ordinary value feedback. Audio Reactive and Always On exclusively own their destination, so value updates cannot compete with the LED. Selecting **Use existing feedback** with **Follow Value** promptly restores ordinary feedback. Existing feedback retains its configured MIDI route; separate LED output uses the MIDI output paired with its input route. If a manually selected LED address overlaps this binding's enabled value output, Mute, or Assign, the help text explains the conflict. Use **Use existing feedback** to control the ordinary Note/CC output, or choose a separate address.

Audio Reactive supports Windows master output, applications (including sessions on non-default playback devices), individual sessions, the focused application, playback devices, and recording devices. Wave Link channels, mixes, and channel-in-mix targets use their corresponding meters; **Game → Mix** uses that exact route. Multiple targets, multiple sessions for an application, and stereo meters use their highest available level. Muted sources contribute zero. Unsupported or missing sources contribute nothing; with no available meter, the LED receives zero.

Live's bar, percentage, and raw MIDI value continue to show the controlled parameter. Audio meters do not change application volume, logical feedback, or OSD values. Button-light settings remain unchanged.

For an X-TOUCH in **MC mode**, select **Automatic** for a recognized USB output, or **Mackie meter** and **Strip 1–8** explicitly. The explicit option also works through rtpMIDI with any port name; pair the binding's input with the intended output in MIDI Routes. Mackie meters use Channel Pressure (Aftertouch), with the strip and meter segment packed into the data byte (`D0`, `(strip−1) × 16 + segment`). MIDI Channel stays fixed at 1. Audio Reactive uses the protocol's dB divisions; Follow Value fills the meter proportionally. Held nonzero segments refresh every 120 ms to prevent the hardware's automatic decay. The separate meter does not replace Pitch Bend motor feedback. This option is for MC mode, not HUI or CTRL mode. See the [Mackie Control metering reference](https://github.com/NicoG60/TouchMCU/blob/main/doc/mackie_control_protocol.md#metering).

The receiving hardware determines how Note velocities or CC values appear. Some LEDs only switch on/off or use specific color codes. Meter LEDs often do not emit MIDI input, so unknown output addresses are entered manually.

Inspired by @jrlpez’s audio-reactive feedback proposal in [#34](https://github.com/prgmitchell/MIDIMaster/pull/34); independently implemented.

### Actions (Buttons)

Buttons typically support:

- `Trigger` (sends a value to the target)
- `Toggle Mute`
- `Hotkey`
- `Open Application`
- `AutoHotkey Script` (runs a selected `.ahk` file through Windows' configured AutoHotkey association)
- `Soundboard` (plays a linked audio file when the button is pressed)
- `Switch Profile` (loads a selected saved profile, including its bindings, MIDI routes, plugin settings, and OSD settings)

Integrations may interpret actions differently depending on the plugin.

### Soundboard Buttons

Choose `Soundboard` from the target picker's Actions category, then select an MP3, WAV, FLAC, OGG/Vorbis, M4A, MP4, or AAC file. A button can contain either one Soundboard or one Macro alongside its normal targets, but never both. Adding a duplicate special target or trying to combine Macro and Soundboard shows an alert without changing the binding. The compact Configure Soundboard editor has play/pause preview controls, a moving waveform playhead and time ruler, draggable start and end handles, playback speed and volume controls, and an output-device selector. The keyboard-accessible trim sliders move by 10 ms with the arrow keys or 100 ms with Shift+arrow.

Soundboard files stay linked at their original absolute paths; profile export does not copy the audio. If a file is moved or unavailable, MIDIMaster preserves the link. Use `Edit Sound` and then `Pick Sound` to choose it again. The selected output is saved with the sound; `System default` keeps following the operating system's default playback device. Audio files must be no larger than 100 MB and no longer than 10 minutes. Pressing the same Soundboard button restarts its sound, while different Soundboard buttons can overlap, including when they use different outputs. Playback continues while MIDIMaster is minimized to the tray.

## Targets

### Built-in Targets

- `Master`: system master volume
- `Focus`: the currently focused session
- `Applications`: discovered audio sessions
- `Playback Devices` / `Recording Devices`
- `Utilities`: media controls, macros, Soundboard, hotkeys, window focus, capture controls, application launch, AutoHotkey scripts, and profile switching

If an application or device disappears, MIDIMaster will show an unavailable entry (greyed).

### Integration Targets (Plugins)

Integrations show up in the target picker under an `Integrations` section.

Examples:

- OBS Studio audio input volume
- Wave Link channel or mix volume. With sounds in your Wave Link 3.5 or later library, a button can also target **Wave Link → Soundboards → [sound name] → Play Sound**.
- Voicemeeter strip/bus levels, routing, hardware devices, MacroButtons, and presets
- FxSound Low/Mid/High EQ, individual bands, effects, processing, and presets
- Philips Hue light/group brightness and on/off

Integrations are implemented by plugins and can be installed/uninstalled without rebuilding MIDIMaster.

## Plugins (Integrations)

Open the Plugins modal (top-right icon).

Each plugin can add its own Plugins tab. The tab can include:

- Connection status
- Connect / Disconnect
- Auto-connect
- Settings fields (host, port, token, etc.)

### Connect / Disconnect

- `Connect` establishes the integration connection and loads targets.
- `Disconnect` intentionally disconnects. Integrations should stop reconnecting until you press Connect again (or you re-enable auto-connect depending on the plugin).

### Auto Connect (Per Profile)

Auto-connect is saved to the active profile.

That means:

- Profile A can auto-connect to OBS
- Profile B can keep OBS disconnected

Switching profiles can change which integrations connect.

## Understanding "Unavailable" (Greyed Targets)

Targets can become greyed/unavailable when:

- The integration is disconnected (OBS/Wave Link not connected)
- The external app is not running
- The plugin is missing

MIDIMaster preserves the saved name/icon of integration targets even when a plugin is missing. You will still see the same target name you chose previously, but it will be marked unavailable.

## Installing and Removing Plugins

### Installing Plugins (.midimaster)

Plugins are distributed as a single `.midimaster` package file.

To install a plugin:

1. Open MIDIMaster.
2. Click the top-right `Plugins` button.
3. Go to the `Installed` tab.
4. Click `Install Plugin...`.
5. Select a `.midimaster` file.

MIDIMaster installs the plugin into its config directory and loads it at runtime.

### Installing Plugins from the Store

MIDIMaster also includes an in-app Store tab that lists plugins from the official catalog.

To install a plugin from the Store:

1. Open MIDIMaster.
2. Click the top-right `Plugins` button.
3. Go to the `Store` tab.
4. Find the plugin and click `Install` (or `Update`).

Notes:

- The official Store is curated.
- Store installs require an internet connection.
- Store downloads are verified by the app before installation.

### Enable / Disable / Uninstall

In `Plugins -> Installed` you can:

- Enable/disable plugins
- Uninstall third-party plugins

Bundled plugins (for example, OBS Studio, Wave Link, Voicemeeter, FxSound, and Philips Hue) cannot be uninstalled, but can be disabled.

### FxSound (Bundled) Quick Setup

The FxSound integration requires FxSound 1.2.11.0 or newer on Windows. MIDIMaster controls the installed FxSound executable directly; no separate helper or service is needed.

1. Start FxSound normally, without administrator privileges. If the installer left it running elevated, quit from the tray and reopen from Start.
2. Open `Plugins -> FxSound` and click `Connect`.
3. For a fader, choose `Integrations -> FxSound -> EQ Low`, `EQ Mid`, or `EQ High`. Individual EQ bands and effects are also available.
4. For a button, choose processing on/off, EQ reset, or a preset.
5. Enable `Auto connect` to attach when FxSound is running. This is off initially and never launches FxSound.

EQ faders range from −12 to +12 dB, with neutral at the midpoint. Low controls bands below 250 Hz, Mid controls 250 Hz to below 4 kHz, and High controls 4 kHz and above. Moving a group sets all its bands to the same gain; when gains differ, feedback shows their average. Profile recall preserves each band's saved gain within a group, provided the EQ layout still matches.

The plugin page provides connection setup only; EQ, effects, processing, and presets are controlled through bindings. Fader writes are batched, and remote changes are polled once per second to update UI and motor feedback. Control writes preserve whether FxSound's window is open or hidden. FxSound's command-line controls have some latency; they are suitable for tone adjustments, rather than rapid audio automation. Reset EQ affects band gains only. Preset switching requires FxSound processing to be enabled.

### Voicemeeter (Bundled) Quick Setup

The Voicemeeter integration supports Voicemeeter Standard, Banana, and Potato on Windows. It uses the Remote API DLL installed by Voicemeeter; no separate helper or network service is required.

1. Start Voicemeeter.
2. Open `Plugins` and select `Voicemeeter`.
3. Click `Connect`, or enable `Auto connect` so MIDIMaster attaches when Voicemeeter is running.
4. Create a binding and choose `Integrations -> Voicemeeter`.
5. Pick a strip, bus, routing button, hardware device, MacroButton, preset, or safe engine action.

Notes:

- Auto connect never launches Voicemeeter. The dashboard's `Launch` button is always an explicit action.
- Faders and knobs receive live parameter feedback; stateful MIDI buttons can follow mute, solo, routing, and MacroButton state.
- The dashboard shows live strip and bus meters only while its tab is open. Meter data is not sent as MIDI feedback.
- Hardware device changes can interrupt audio. `Restart engine` asks for confirmation.
- MacroButton aliases use lines such as `1: Stream mute`. Preset targets use lines such as `1: Streaming`; these labels are saved per MIDIMaster profile.
- System settings, VBAN, patch matrices, recorder controls, shutdown, reset, and arbitrary Voicemeeter scripts are intentionally not exposed.

### Philips Hue (Bundled) Quick Setup

1. Open `Plugins` and select `Philips Hue`.
2. Click `Discover` (or manually enter your bridge IP).
3. Press the physical button on your Hue Bridge.
4. Click `Pair`.
5. Click `Connect`.

Once connected, Hue lights and groups appear in the Integrations target picker.
Faders control Hue brightness. Button bindings let you choose a light or group, then choose `Toggle On/Off`, `Turn On`, or `Turn Off`.

### Where Plugins Are Stored (Advanced)

MIDIMaster stores plugins in its config directory:

`<app_config_dir>/plugins/<plugin_id>/manifest.json`

Typical locations (can vary by packaging):

- Windows: `C:\Users\<you>\AppData\Roaming\MIDIMaster\plugins\`

Each plugin lives in its own folder named after the plugin id.

### Manual Install / Removal (Advanced)

If needed (for development or recovery), you can still manage plugin folders manually:

- Install: place a folder at `plugins/<plugin_id>/` containing `manifest.json` and your entry file.
- Remove: delete the folder `plugins/<plugin_id>/`.

Bindings that used that plugin will still display their stored names/icons, but will be unavailable.

## Troubleshooting

### Targets stay unavailable even after connecting

1. Open `Plugins` and confirm the integration is connected.
2. Wait a moment; some integrations load targets asynchronously.
3. Disconnect then Connect once.
4. Verify you are on the expected Profile (auto-connect is per-profile).

### Integration target list is empty

Most integrations only return target lists when connected.

- Connect the integration in the Plugins modal.
- Try again.

### Motor faders do not move

- Open `MIDI Routes` and confirm the binding's input device route is enabled.
- Confirm that route has the correct MIDI Output device selected.
- Confirm the integration/plugin is connected.
- Ensure the binding is to a target that supports feedback updates.

### I installed a plugin but it does not appear

- Confirm the folder structure is:

  `plugins/<plugin_id>/manifest.json`

- Confirm `manifest.json` has correct `id`, `api_version`, and `entry`.
- Restart MIDIMaster.
