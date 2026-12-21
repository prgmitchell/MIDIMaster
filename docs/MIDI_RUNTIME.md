# MIDI runtime audit and design

The runtime should give the same result for a turn of an encoder whether the window renders one frame or ten. Rust resolves the control and applies each accepted movement. The window displays the resulting position. A plugin or device can subsequently report its actual state.

## Design priorities

1. Preserve the user's intent under load. A later fader position can replace an earlier position. Five turns of an encoder are five changes. Press and release are separate events.
2. Give each decision one owner. The editor describes a mapping. The native runtime interprets it and owns its history. Audio devices and plugins own the observed result. The UI can drop intermediate frames without changing the action.
3. Keep stored profiles and the plugin protocol compatible. The runtime can build indexes from existing profiles on activation. Requiring a profile migration or a coordinated plugin release would add recovery work for users without improving input handling.

## Findings

| User-visible problem | Cause in the previous implementation | Change |
| --- | --- | --- |
| Fast turns could move farther down than up. | The queue preserved CC 127 but combined repeated CC 1. Those bytes can mean −1 and +1 on the same encoder. | The active mapping determines which messages require ordering. |
| A slider could disagree with the audio. | JavaScript decoded relative messages again after animation-frame batching. It also tracked its own starting level and encoder format. | The renderer batches resolved positions. It still receives raw values for live previews. |
| The first move to zero could do nothing. | A new binding looked like a recent input at zero. The jitter filter could also reject the last step from 1 to 0. | A fresh binding has no input timestamp. Absolute CC endpoints pass the jitter filter. |
| Short taps could leave lights on. | Debounce could reject the release. Removing and recreating a retry counter could let an old task match a later press. | A held button can release during debounce. The dispatcher owns one replaceable deadline per control. |
| Disabling output could make an encoder jump in volume. | Polling skipped bindings without hardware output before updating their relative starting level. | The input baseline and mute modifiers update independently of motor and LED output. |
| Changing profiles or reconnecting one controller could disturb other controls. | Profile loads retained per-control history, while route changes cleared it globally. | Profile activation retires previous input history. Route changes retire affected ports. |
| Pressing a second profile button during a switch could leave the first profile selected. | A busy flag discarded the second request before the first load finished. | Profile operations run in order and check the current name when each request begins. |
| An integration button could look momentary in the window but behave as a toggle on the controller. | Separate rules for dispatch, input feedback and lighting gave different precedence to explicit plugin metadata and older OBS conventions. | One native rule classifies each target. A desktop workflow verifies the displayed state, plugin events and light together. |
| A connected surface could start with dark lights or misplaced faders. | Plugin state could arrive before the first port opened. The driver could also accept writes while the surface was still starting. | Opening the saved route preserves those samples. Each newly opened output replays current feedback after 2, 10 and 30 seconds. |
| A network surface could stay dark after all three retries. | The MIDI interface could accept writes before its peer was ready. Without control input or a port change, nothing triggered another full refresh. | Each route refreshes every 10 seconds by default, even when the surface stays silent. |

## Ownership and timing

1. [ProfileSnapshot](../src-tauri/src/profile_snapshot.rs) indexes binding IDs, exact controls, unique fallback controls and modifiers. A successful profile write publishes the same immutable snapshot to readers and the input queue. The device callback takes only the queue lock.
2. [MidiEventQueue](../src-tauri/src/midi_event_queue.rs) retains ordered deltas, button and modifier events. It can replace continuous positions for the same control. The two queues share sequence ordering and remain bounded. Overload can still drop input and is counted in diagnostics.
3. [The dispatcher](../src-tauri/src/runtime_midi.rs) handles learning, resolves a mapping, filters input and executes actions. The dispatch lock covers each drained batch and changes to control ownership. [Button retries](../src-tauri/src/runtime_midi/button_state.rs) use the same loop and sleep until the next deadline or input. Program Change has no release, so an activity indicator uses a 100 ms pulse.
4. [Feedback synchronization](../src-tauri/src/feedback/sync.rs) reads audio outside the profile lock and checks the snapshot before updating cached control values. Mute transitions can hold a motor position for 700 ms without changing the encoder's logical baseline.
5. [The renderer](../src/app/controllers/midi_display.js) uses the optional `mapped` field of `midi_event` for the profile, binding ID, button flag, position and toggle result. Raw-only input can update a preview without moving a mapped slider. A position records accepted input. It does not acknowledge an external device or plugin write.
6. [Profile loading](../src/features/profiles/controllers/profile_loading.js) serializes selection, creation, deletion and the save-and-load part of import. A transition flushes pending edits, captures current target state, activates a profile and waits for its MIDI routes. This queue is separate from [profile writes](../src/features/profiles/write_queue.js) because a transition may itself need to write a routing change.
7. [Integration targets](../src-tauri/src/model/target_types.rs) declare momentary or stateful button behavior through `action_kind`. Legacy OBS targets can infer it from the action. This controls which edges the host forwards and how it interprets feedback. Plugins implement their own actions.
8. [Output feedback](../src-tauri/src/midi/feedback_state.rs) keeps the latest bytes for each physical address. The startup retries combine missed deadlines into one replay and stop after the third deadline. If the first decoded control arrives later, the next feedback cycle after detection replays the current values for that input once. MIDI clock and active sensing leave this recovery available. A recent manual or scene resync suppresses an immediate duplicate. The independent 10-second refresh is enabled per route by default.

Versions 4.9.15 through 4.9.17 stored the same flag for the default and an explicit opt-out. When loading older profiles, imports or app settings, 4.9.18 turns refresh on once without enabling disabled routes. Each saved file records the feedback defaults version so later opt-outs survive restarts.

## Verification

The silent network test starts in the tray with a pre-upgrade route, discards the first 32 seconds of output and checks that six motor positions and a button light arrive without any input or manual refresh. Another desktop test turns the default off in MIDI Routes and verifies it remains off after a restart.

Run `npm test` on Windows for the Tauri and WebView2 desktop suite. Use `npm run test:e2e -- --filter "^MIDI|startup replays|^Wave Link"` for the controller scenarios. The [E2E driver](../src-tauri/src/midi/e2e.rs) supplies isolated MIDI ports, delivers raw input through the registered callback and records encoded output. The application opens routes, dispatches input and manages feedback on its normal timers.

The startup scenario publishes plugin state before the output appears, discards early writes and checks the three retries with periodic refresh disabled. It changes volume between retries, checks the new motor and meter values, clicks Resync and exercises the mapped button. The tray startup scenario sends clock and active sensing, discards all three retries and then presses a mapped button. It checks the updated state of 8 motors, 8 meters and 24 lights, and verifies that the next press does not trigger another motor replay.

The [Wave Link tray scenario](../scripts/e2e/wavelink.mjs) starts a local mixer at zero and acknowledges saved channel and mix settings without sending change notifications. The plugin reads back the applied levels after a successful restore. The test checks two motor positions, a mute light and a meter, including a mix level that the mixer limited below the saved value.

For a startup report, compare `midi::startup_feedback_replay`, `midi::first_control_input` and `midi::late_input_feedback_replay`. Each retry records its scheduled delay and counts the pending messages, including nonzero pitch bends, lit notes and active meter strips. A successful `driver_flush` means the MIDI driver accepted the writes. It cannot confirm receipt at the surface.

The encoder scenario starts a simulated endpoint at 50% with hardware feedback off. MIDI values 1, 2, 3, 4 and 5 represent fifteen positive steps. The test checks five applied actions, no combined deltas, 80% endpoint volume and an 80% slider.

The profile scenario sends two consecutive switch requests through Tauri and checks the displayed sequence and the final native profile. The plugin button scenario uses [integration examples](../scripts/fixtures/integration-buttons.json) to check protocol values, MIDI light output and window visuals.

For hardware validation, connect two surfaces, hold an activity button on one, reconnect the other and release the button. Verify that the first LED stops refreshing and the other surface receives its own feedback. Repeat with a separate indicator, a latched mute button and a motorized fader. Check the volume against the actual device or plugin after an external change.

## Remaining design work

- Profile operations span the renderer's write queue, native profile commands and target checkpoints. A profile revision on writes and asynchronous observations would distinguish two loads of the same name. Test an old plugin callback arriving during a reload before changing that contract.
- Native actions and hardware retries run on the same dispatcher. A slow integration or audio call can delay later input. Measure queue delay with live controllers before introducing more workers. Any split must preserve ordering for actions that affect the same target.
- Extend the shared button examples to mixed plugin and local targets, then check import and edit round trips. The editor and Rust still describe mapping completeness separately. A useful acceptance test is that every mapping the editor marks complete survives a save and reload with the same behavior.
