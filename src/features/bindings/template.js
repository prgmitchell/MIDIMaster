// Shared configuration markup for faders, buttons, and their specialized editors.
export const bindingsTemplate = `<div id="binding-config-panel" class="target-panel hidden">
    <div class="target-panel-content binding-config-content">
      <div class="target-panel-header">
        <button id="binding-config-back" type="button" class="target-panel-back binding-config-back hidden" aria-label="Back" data-i18n-aria-label="common.back">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>
        <span id="binding-config-title" data-i18n="bindings.faderConfiguration">Fader Configuration</span>
        <button id="binding-config-close" type="button" class="target-panel-close">x</button>
      </div>
      <div class="binding-config-body">
        <div class="binding-config-layout">
          <div class="binding-config-main-column">
            <section class="binding-config-section binding-config-section--name">
              <label class="binding-config-stack">
                <span class="binding-config-title" data-i18n="common.name">Name</span>
                <input id="binding-config-name" type="text" placeholder="Binding name" name="binding-config-name" autocomplete="new-password" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-i18n-placeholder="bindings.bindingNamePlaceholder" />
              </label>
            </section>

            <section id="binding-config-button-light-section" class="binding-config-section binding-config-section--button-light hidden">
              <div class="binding-config-title-row">
                <span class="binding-config-title" data-i18n="bindings.light">Light</span>
              </div>
              <label class="binding-config-select-row" id="binding-config-button-light-select-row">
                <span class="binding-config-toggle-copy">
                  <span class="binding-config-toggle-title" data-i18n="bindings.toggleMuteLight">Button light</span>
                  <span class="binding-config-toggle-help" data-i18n="bindings.toggleMuteLightHelp">Choose when the button light turns on.</span>
                </span>
                <select id="binding-config-button-light-select" class="binding-config-light-select" aria-label="Button light" data-i18n-aria-label="bindings.toggleMuteLight">
                  <option value="Disabled" data-i18n="bindings.feedbackDisabled">Disabled</option>
                  <option value="MappedWhenAssigned" data-i18n="bindings.buttonLightWhenMapped">When Mapped</option>
                  <option value="FollowState" data-i18n="bindings.buttonLightWhenOn">When On</option>
                  <option value="InvertState" data-i18n="bindings.buttonLightWhenOff">When Off</option>
                  <option value="Pressed" data-i18n="bindings.buttonLightWhilePressed">While Pressed</option>
                </select>
              </label>
              <div id="binding-config-indicator-custom" class="binding-config-indicator-custom">
                <div class="binding-config-indicator-heading">
                  <span class="binding-config-toggle-title" data-i18n="bindings.indicatorOutput">Indicator output</span>
                  <span class="binding-config-toggle-help" data-i18n="bindings.indicatorOutputHelp">MIDI address that receives LED feedback.</span>
                </div>
                <label class="binding-config-indicator-field">
                  <span data-i18n="bindings.indicatorType">Type</span>
                  <select id="binding-config-indicator-msg-type" class="binding-config-light-select" aria-label="Indicator message type" data-i18n-aria-label="bindings.indicatorMessageType">
                    <option value="Note">Note</option>
                    <option value="ControlChange">CC</option>
                  </select>
                </label>
                <label class="binding-config-indicator-field">
                  <span data-i18n="bindings.indicatorChannel">Channel</span>
                  <input id="binding-config-indicator-channel" type="number" min="1" max="16" step="1" inputmode="numeric" aria-label="Indicator channel" data-i18n-aria-label="bindings.indicatorChannelLabel" />
                </label>
                <label class="binding-config-indicator-field">
                  <span data-i18n="bindings.indicatorControl">Control</span>
                  <input id="binding-config-indicator-controller" type="number" min="0" max="127" step="1" inputmode="numeric" aria-label="Indicator control" data-i18n-aria-label="bindings.indicatorControlLabel" />
                </label>
                <div class="binding-config-indicator-actions">
                  <button id="binding-config-indicator-learn" type="button" class="binding-config-button binding-config-button--primary binding-config-icon-button" aria-label="Learn indicator output" title="Learn indicator output" data-i18n-aria-label="bindings.learnIndicatorOutput" data-i18n-title="bindings.learnIndicatorOutput">
                    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                      <circle cx="12" cy="12" r="7"></circle>
                      <circle cx="12" cy="12" r="2.5"></circle>
                      <path d="M12 2v3M12 19v3M2 12h3M19 12h3"></path>
                    </svg>
                  </button>
                  <button id="binding-config-indicator-clear" type="button" class="binding-config-button binding-config-button--secondary binding-config-icon-button" aria-label="Reset indicator output" title="Reset indicator output" data-i18n-aria-label="bindings.resetIndicatorOutput" data-i18n-title="bindings.resetIndicatorOutput">
                    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                      <path d="M4 7v5h5"></path>
                      <path d="M5.5 12A7 7 0 1 0 8 6.7L4 10.5"></path>
                    </svg>
                  </button>
                </div>
              </div>
            </section>

            <section id="binding-config-macro-summary-section" class="binding-config-section binding-config-section--macro-summary hidden">
              <div class="binding-config-title-row">
                <span class="binding-config-title" data-i18n="macro.title">Macro</span>
                <div class="binding-config-title-actions">
                  <button id="binding-config-macro-edit" type="button" class="binding-config-button binding-config-button--primary" data-i18n="macro.edit">Edit Macro</button>
                </div>
              </div>
              <div id="binding-config-macro-summary" class="binding-config-macro-summary"></div>
            </section>

            <section id="binding-config-macro-section" class="binding-config-section binding-config-section--macro hidden">
              <div class="binding-config-title-row">
                <span class="binding-config-title" data-i18n="macro.title">Macro</span>
                <div class="binding-config-title-actions">
                  <button id="binding-config-macro-add-action" type="button" class="binding-config-button binding-config-button--secondary" data-i18n="macro.step.action">Action</button>
                  <button id="binding-config-macro-add-wait" type="button" class="binding-config-button binding-config-button--secondary" data-i18n="macro.step.wait">Wait</button>
                  <button id="binding-config-macro-add-parallel" type="button" class="binding-config-button binding-config-button--secondary" data-i18n="macro.step.parallelGroup">Parallel</button>
                </div>
              </div>
              <div id="binding-config-macro-list" class="binding-config-macro-list"></div>
            </section>

            <section id="binding-config-soundboard-section" class="binding-config-section binding-config-section--soundboard hidden">
              <div class="soundboard-file-row">
                <div class="soundboard-file-copy">
                  <span class="binding-config-toggle-title" data-i18n="soundboard.audioFile">Audio file</span>
                  <span id="binding-config-soundboard-file" class="soundboard-file-name"></span>
                  <span id="binding-config-soundboard-status" class="soundboard-file-status" role="status" aria-live="polite"></span>
                </div>
                <div class="soundboard-transport">
                  <button id="binding-config-soundboard-preview" type="button" class="soundboard-transport-button" data-state="stopped" aria-label="Play preview" data-i18n-aria-label="soundboard.previewPlay">
                    <svg class="soundboard-transport-icon soundboard-transport-icon--play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"></path></svg>
                    <svg class="soundboard-transport-icon soundboard-transport-icon--pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zm6 0h4v14h-4z"></path></svg>
                  </button>
                  <span id="binding-config-soundboard-playback-time" class="soundboard-playback-time">0:00.000</span>
                </div>
                <button id="binding-config-soundboard-replace" type="button" class="binding-config-button binding-config-button--secondary" data-i18n="soundboard.pickSound">Pick Sound</button>
              </div>
              <div class="soundboard-waveform-shell">
                <canvas id="binding-config-soundboard-waveform" class="soundboard-waveform" width="1024" height="240" tabindex="0" aria-label="Sound waveform with draggable trim handles" data-i18n-aria-label="soundboard.waveformLabel"></canvas>
                <div class="soundboard-waveform-empty" aria-hidden="true">
                  <svg viewBox="0 0 64 32" aria-hidden="true">
                    <path d="M3 16h5m4-7v14m6-19v24m6-17v10m6-15v20m6-11v2m6-9v16m6-5v10m6-13v6m5-6h2"></path>
                  </svg>
                  <strong data-i18n="soundboard.noFile">No audio file selected</strong>
                </div>
              </div>
              <div class="soundboard-time-row" aria-live="polite">
                <span><span data-i18n="soundboard.start">Start</span> <strong id="binding-config-soundboard-start-time">0:00.000</strong></span>
                <span><span data-i18n="soundboard.selection">Selection</span> <strong id="binding-config-soundboard-selection-time">0:00.000</strong></span>
                <span><span data-i18n="soundboard.end">End</span> <strong id="binding-config-soundboard-end-time">0:00.000</strong></span>
              </div>
              <div class="soundboard-accessible-controls">
                <label>
                  <span data-i18n="soundboard.startHandle">Trim start</span>
                  <input id="binding-config-soundboard-start" type="range" min="0" max="0" step="10" value="0" />
                </label>
                <label>
                  <span data-i18n="soundboard.endHandle">Trim end</span>
                  <input id="binding-config-soundboard-end" type="range" min="0" max="0" step="10" value="0" />
                </label>
              </div>
              <div class="soundboard-options-grid">
                <fieldset class="soundboard-routing-row">
                  <legend data-i18n="soundboard.routing">Send sound to</legend>
                  <label class="soundboard-route-option">
                    <span>
                      <strong data-i18n="soundboard.monitor">Monitor</strong>
                      <small data-i18n="soundboard.monitorHelp">Play through the selected output device.</small>
                    </span>
                    <span class="settings-toggle"><input id="binding-config-soundboard-monitor" type="checkbox" checked /><span class="plugins-toggle-ui" aria-hidden="true"></span></span>
                  </label>
                  <label id="binding-config-soundboard-virtual-mic-option" class="soundboard-route-option is-unavailable">
                    <span>
                      <strong data-i18n="soundboard.virtualMicrophone">Virtual microphone</strong>
                      <small id="binding-config-soundboard-virtual-mic-help" data-i18n="virtualAudio.checking">Checking Virtual Audio…</small>
                    </span>
                    <span class="settings-toggle"><input id="binding-config-soundboard-virtual-mic" type="checkbox" aria-describedby="binding-config-soundboard-virtual-mic-help" disabled /><span class="plugins-toggle-ui" aria-hidden="true"></span></span>
                  </label>
                </fieldset>
                <div class="soundboard-output-row">
                  <span id="binding-config-soundboard-output-label" data-i18n="soundboard.outputDevice">Output device</span>
                  <select id="binding-config-soundboard-output" aria-labelledby="binding-config-soundboard-output-label"></select>
                </div>
                <label class="soundboard-slider-row">
                  <span data-i18n="soundboard.speed">Speed</span>
                  <input id="binding-config-soundboard-speed" type="range" min="50" max="200" step="5" value="100" />
                  <strong id="binding-config-soundboard-speed-value">1.00×</strong>
                </label>
                <label class="soundboard-slider-row">
                  <span data-i18n="soundboard.volume">Sound volume</span>
                  <input id="binding-config-soundboard-volume" type="range" min="0" max="100" step="1" value="100" />
                  <strong id="binding-config-soundboard-volume-value">100%</strong>
                </label>
              </div>
            </section>

            <section id="binding-config-curve-section" class="binding-config-section binding-config-section--curve">
              <div class="binding-config-title-row">
                <span class="binding-config-title" data-i18n="bindings.curve">Curve</span>
              </div>
              <div class="binding-config-curve-toolbar">
                <span class="binding-config-curve-toolbar-label" data-i18n="bindings.presets">Presets</span>
                <div id="binding-config-curve-preset-root" class="binding-config-curve-preset-root">
                  <button
                    id="binding-config-curve-preset-button"
                    type="button"
                    class="binding-config-curve-preset-button"
                    aria-haspopup="listbox"
                    aria-expanded="false"
                  >Linear</button>
                  <div id="binding-config-curve-preset-menu" class="binding-config-curve-preset-menu hidden">
                    <label class="binding-config-curve-preset-search">
                      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path d="m21 21-4.3-4.3M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Z" />
                      </svg>
                      <input id="binding-config-curve-preset-search" type="search" placeholder="Search presets..." autocomplete="off" data-i18n-placeholder="bindings.curvePresetSearchPlaceholder" />
                    </label>
                    <div id="binding-config-curve-preset-list" class="binding-config-curve-preset-list" role="listbox" aria-label="Curve presets" data-i18n-aria-label="bindings.curvePresetOptions"></div>
                  </div>
                </div>
                <button id="binding-config-curve-preset-save" type="button" class="binding-config-button binding-config-button--primary" data-i18n="bindings.saveCurrentCurve">Save Current</button>
                <button id="binding-config-custom-reset" type="button" class="binding-config-button binding-config-button--secondary" data-i18n="common.reset">Reset</button>
              </div>
              <div id="binding-config-curve-preset-form" class="binding-config-curve-preset-dialog hidden" role="dialog" aria-modal="true" aria-labelledby="binding-config-curve-preset-form-title">
                <div class="binding-config-curve-preset-dialog-card">
                  <span id="binding-config-curve-preset-form-title" class="binding-config-curve-preset-form-title" data-i18n="bindings.curvePresetSaveTitle">Save Curve Preset</span>
                  <input id="binding-config-curve-preset-name" type="text" maxlength="64" placeholder="Preset name" autocomplete="off" spellcheck="false" data-i18n-placeholder="bindings.curvePresetNamePlaceholder" />
                  <div class="binding-config-curve-preset-dialog-actions">
                    <button id="binding-config-curve-preset-form-cancel" type="button" class="binding-config-button binding-config-button--secondary" data-i18n="common.cancel">Cancel</button>
                    <button id="binding-config-curve-preset-form-save" type="button" class="binding-config-button binding-config-button--primary" data-i18n="common.save">Save</button>
                  </div>
                </div>
              </div>
              <div id="binding-config-curve-cards" class="binding-config-curve-cards" role="listbox" aria-label="Fader curve options" data-i18n-aria-label="bindings.curveOptions"></div>
              <p id="binding-config-curve-help" class="binding-config-curve-help" data-i18n="bindings.linearHelp">Linear response. Output value changes at the same rate as the fader movement.</p>
            </section>

            <section id="binding-config-outputs-section" class="binding-config-section binding-config-section--outputs hidden">
              <div class="binding-config-title-row">
                <span class="binding-config-title" data-i18n="bindings.outputs">Outputs</span>
                <div class="binding-config-modifier-toolbar">
                  <button id="binding-config-output-add" type="button" class="binding-config-button binding-config-button--primary binding-config-icon-button" aria-label="Add output" title="Add output" data-i18n-aria-label="bindings.addOutput" data-i18n-title="bindings.addOutput" aria-haspopup="menu" aria-expanded="false">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16" /></svg>
                  </button>
                  <div id="binding-config-output-menu" class="binding-config-mode-menu hidden" role="menu">
                    <button type="button" class="binding-config-mode-option" data-output-kind="Feedback" role="menuitem" data-i18n="bindings.feedbackOutput">Feedback output</button>
                    <button type="button" class="binding-config-mode-option" data-output-kind="Led" role="menuitem" data-i18n="bindings.ledOutput">LED output</button>
                  </div>
                </div>
              </div>
              <p class="binding-config-toggle-help" data-i18n="bindings.outputsHelp" data-i18n-title="bindings.outputsHelp">Send fader values and LED feedback to your MIDI devices. Multiple feedback and LED outputs can be added.</p>
              <div id="binding-config-outputs-list" class="binding-config-outputs-list"></div>
              <div class="binding-config-output-controls hidden">
            <div id="binding-config-feedback-output-section" class="binding-config-output-settings binding-config-section--feedback-output hidden">
              <div id="binding-config-feedback-output-custom" class="binding-config-indicator-custom binding-config-feedback-output-custom">
                <div class="binding-config-indicator-heading">
                  <span class="binding-config-toggle-title" data-i18n="bindings.feedbackOutput">Feedback output</span>
                  <span class="binding-config-toggle-help" data-i18n="bindings.feedbackOutputHelp">Note, CC, or Pitch Bend address that receives fader feedback.</span>
                </div>
                <label class="binding-config-indicator-field">
                  <span data-i18n="bindings.indicatorType">Type</span>
                  <select id="binding-config-feedback-msg-type" class="binding-config-light-select" aria-label="Feedback message type" data-i18n-aria-label="bindings.feedbackMessageType">
                    <option value="Disabled" data-i18n="bindings.feedbackDisabled">Disabled</option>
                    <option value="Note">Note</option>
                    <option value="ControlChange">CC</option>
                    <option value="PitchBend" data-i18n="bindings.pitchBend">Pitch Bend</option>
                  </select>
                </label>
                <label class="binding-config-indicator-field">
                  <span data-i18n="bindings.indicatorChannel">Channel</span>
                  <input id="binding-config-feedback-channel" type="number" min="1" max="16" step="1" inputmode="numeric" aria-label="Feedback channel" data-i18n-aria-label="bindings.feedbackChannelLabel" />
                </label>
                <label class="binding-config-indicator-field">
                  <span data-i18n="bindings.indicatorControl">Control</span>
                  <input id="binding-config-feedback-controller" type="number" min="0" max="127" step="1" inputmode="numeric" aria-label="Feedback control" data-i18n-aria-label="bindings.feedbackControlLabel" />
                </label>
                <div class="binding-config-indicator-actions">
                  <button id="binding-config-feedback-learn" type="button" class="binding-config-button binding-config-button--primary binding-config-icon-button" aria-label="Learn feedback output" title="Learn feedback output" data-i18n-aria-label="bindings.learnFeedbackOutput" data-i18n-title="bindings.learnFeedbackOutput">
                    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                      <circle cx="12" cy="12" r="7"></circle>
                      <circle cx="12" cy="12" r="2.5"></circle>
                      <path d="M12 2v3M12 19v3M2 12h3M19 12h3"></path>
                    </svg>
                  </button>
                  <button id="binding-config-feedback-clear" type="button" class="binding-config-button binding-config-button--secondary binding-config-icon-button" aria-label="Reset feedback output" title="Reset feedback output" data-i18n-aria-label="bindings.resetFeedbackOutput" data-i18n-title="bindings.resetFeedbackOutput">
                    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                      <path d="M4 7v5h5"></path>
                      <path d="M5.5 12A7 7 0 1 0 8 6.7L4 10.5"></path>
                    </svg>
                  </button>
                </div>
              </div>
            </div>

            <div id="binding-config-led-section" class="binding-config-output-settings binding-config-section--led hidden">
              <div class="binding-config-led-heading">
                <span class="binding-config-toggle-title" data-i18n="bindings.ledOutput">LED output</span>
                  <select id="binding-config-feedback-mode" class="binding-config-light-select" aria-label="Feedback mode" data-i18n-aria-label="bindings.feedbackMode">
                    <option value="FollowValue" data-i18n="bindings.followValue">Follow Value</option>
                    <option value="AudioReactive" data-i18n="bindings.audioReactive">Audio Reactive</option>
                    <option value="AlwaysOn" data-i18n="bindings.alwaysOn">Always On</option>
                  </select>
              </div>
              <span id="binding-config-led-help" class="binding-config-toggle-help" data-i18n="bindings.ledExistingFeedbackHelp">Keeps your existing LED feedback unchanged.</span>
              <div class="binding-config-led-fields">
                <label class="binding-config-indicator-field">
                  <span data-i18n="bindings.indicatorType">Type</span>
                  <select id="binding-config-led-msg-type" class="binding-config-light-select" aria-label="LED message type" data-i18n-aria-label="bindings.ledMessageType">
                    <option value="Existing" data-i18n="bindings.ledExistingFeedback">Existing</option>
                    <option value="Automatic" data-i18n="bindings.ledAutomatic">Automatic</option>
                    <option value="ChannelPressure" data-i18n="bindings.ledMackieMeter">Mackie meter</option>
                    <option value="Note">Note</option>
                    <option value="ControlChange">CC</option>
                  </select>
                </label>
                <label class="binding-config-indicator-field">
                  <span data-i18n="bindings.indicatorChannel">Channel</span>
                  <input id="binding-config-led-channel" type="number" min="1" max="16" step="1" inputmode="numeric" aria-label="LED channel" data-i18n-aria-label="bindings.ledChannelLabel" />
                </label>
                <label class="binding-config-indicator-field">
                  <span data-i18n="bindings.indicatorControl">Control</span>
                  <input id="binding-config-led-controller" type="number" min="0" max="127" step="1" inputmode="numeric" aria-label="LED control" data-i18n-aria-label="bindings.ledControlLabel" />
                </label>
              </div>
            </div>
              </div>
            </section>

          </div>

          <aside class="binding-config-preview-column">
            <section class="binding-config-preview-shell">
              <div class="binding-config-preview-card">
                <div class="binding-config-title-row">
                  <span class="binding-config-title" data-i18n="bindings.live">Live</span>
                </div>
                <div class="binding-config-preview-stage">
                  <div class="binding-config-preview-stage-title binding-config-title" data-i18n="bindings.live">Live</div>
                  <div class="binding-config-preview-target">
                    <div id="binding-config-preview-target-icon" class="binding-config-preview-target-icon" aria-hidden="true"></div>
                    <div class="binding-config-preview-target-copy">
                      <div id="binding-config-preview-target-label" class="binding-config-preview-target-label" data-i18n="common.target">Target</div>
                      <div id="binding-config-preview-target-tags" class="binding-config-preview-target-tags"></div>
                    </div>
                  </div>
                  <div class="binding-config-preview-fader">
                    <div class="binding-config-preview-scale">
                      <span>100</span>
                      <span>75</span>
                      <span>50</span>
                      <span>25</span>
                      <span>0</span>
                    </div>
                    <div class="binding-config-preview-track">
                      <div id="binding-config-preview-fill" class="binding-config-preview-fill"></div>
                      <div id="binding-config-preview-thumb" class="binding-config-preview-thumb"></div>
                    </div>
                  </div>
                  <div id="binding-config-preview-button" class="binding-config-preview-button hidden" aria-hidden="true">
                    <div id="binding-config-preview-button-face" class="binding-config-preview-button-face">
                      <span id="binding-config-preview-button-label" class="binding-config-preview-button-label" data-i18n="bindings.button">Button</span>
                    </div>
                  </div>
                </div>
                <div class="binding-config-preview-meta">
                  <div class="binding-config-preview-value-block">
                    <div id="binding-config-preview-value" class="binding-config-preview-value">0%</div>
                    <div id="binding-config-preview-status" class="binding-config-preview-status" data-i18n="bindings.waitingForLiveInput">Waiting for live input</div>
                  </div>
                  <div class="binding-config-preview-summary binding-config-preview-summary--midi">
                    <div class="binding-config-preview-summary-row">
                      <span class="binding-config-preview-summary-label" data-i18n="bindings.mainMidi">Main MIDI</span>
                      <span id="binding-config-preview-main-midi" class="binding-config-preview-summary-value" data-i18n="bindings.notMapped">Not mapped</span>
                    </div>
                    <div class="binding-config-preview-summary-row">
                      <span class="binding-config-preview-summary-label" data-i18n="common.value">Value</span>
                      <span id="binding-config-preview-midi-value" class="binding-config-preview-summary-value">0 / 127</span>
                    </div>
                  </div>
                  <section id="binding-config-button-learn-section" class="binding-config-section binding-config-section--button-learn hidden">
                    <div class="binding-config-title-row">
                      <span class="binding-config-title" data-i18n="common.learn">Learn</span>
                    </div>
                    <div class="binding-config-preview-learn-row">
                      <button id="binding-config-button-learn-button" type="button" class="binding-config-button binding-config-button--primary" data-i18n="bindings.learnButton">Learn Button</button>
                      <div id="binding-config-button-learn-indicator" class="binding-config-preview-learn-indicator hidden" aria-live="polite">
                        <div class="learn-panel-spinner" aria-hidden="true"></div>
                        <span id="binding-config-button-learn-status" data-i18n="bindings.waitingMidiInput">Waiting for MIDI input...</span>
                      </div>
                    </div>
                  </section>
              <div id="binding-config-preview-learn-shell" class="binding-config-preview-learn-shell">
                <div class="binding-config-title-row">
                  <span class="binding-config-title" data-i18n="common.learn">Learn</span>
                </div>
                <div class="binding-config-preview-learn-row">
                  <button id="binding-config-preview-learn-button" type="button" class="binding-config-button binding-config-button--primary" data-i18n="bindings.learnFader">Learn Fader</button>
                  <div id="binding-config-preview-learn-indicator" class="binding-config-preview-learn-indicator hidden" aria-live="polite">
                    <div class="learn-panel-spinner" aria-hidden="true"></div>
                    <span id="binding-config-preview-learn-status" data-i18n="bindings.waitingMidiInput">Waiting for MIDI input...</span>
                  </div>
                </div>
              </div>
                </div>
              </div>
            </section>
              <section id="binding-config-modifiers-section" class="binding-config-section binding-config-section--modifiers hidden">
                <div class="binding-config-title-row">
                  <span class="binding-config-title" data-i18n="bindings.modifiers">Modifiers</span>
                  <div class="binding-config-modifier-toolbar">
                    <button id="binding-config-modifier-add" type="button" class="binding-config-button binding-config-button--primary binding-config-icon-button" aria-label="Add modifier" data-i18n-aria-label="bindings.addModifier" title="Add modifier" data-i18n-title="bindings.addModifier" aria-haspopup="menu" aria-expanded="false">
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16" /></svg>
                    </button>
                    <div id="binding-config-modifier-menu" class="binding-config-mode-menu hidden" role="menu">
                      <button type="button" class="binding-config-mode-option" data-modifier-kind="Mute" role="menuitem" data-i18n="bindings.mute">Mute</button>
                      <button type="button" class="binding-config-mode-option" data-modifier-kind="Solo" role="menuitem" data-i18n="bindings.solo">Solo</button>
                      <button type="button" class="binding-config-mode-option" data-modifier-kind="Assign" role="menuitem" data-i18n="common.assign">Assign</button>
                    </div>
                  </div>
                </div>
                <p class="binding-config-toggle-help" data-i18n="bindings.modifiersHelp" data-i18n-title="bindings.modifiersHelp">Add mute, solo, or assign actions for this fader. Multiple modifiers can be added.</p>
                <template id="binding-config-modifier-row-template">
                  <div class="binding-config-modifier-row">
                    <button type="button" class="binding-config-modifier-grip"><span class="drag-grip" aria-hidden="true"></span></button>
                    <span class="binding-config-modifier-icon" aria-hidden="true"></span>
                    <div class="binding-config-modifier-copy"><strong></strong><span class="binding-config-modifier-mapping"></span></div>
                    <select class="binding-config-modifier-mode"></select>
                    <button type="button" class="binding-config-button binding-config-button--primary binding-config-icon-button" data-modifier-learn></button>
                    <button type="button" class="binding-config-button binding-config-button--secondary binding-config-icon-button" data-modifier-remove></button>
                  </div>
                </template>
                <div id="binding-config-modifiers-list" class="binding-config-modifiers-list"></div>
              </section>
          </aside>
        </div>

      </div>
        <div class="binding-config-footer">
          <button id="binding-config-cancel" type="button" class="binding-config-button binding-config-button--secondary" data-i18n="common.cancel">Cancel</button>
          <button id="binding-config-save" type="button" class="binding-config-button binding-config-button--primary" data-i18n="common.save">Save</button>
        </div>
    </div>
  </div>`;
