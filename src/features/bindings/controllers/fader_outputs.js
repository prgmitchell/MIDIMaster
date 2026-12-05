import {
  createSelectDropdownShell,
  renderNativeSelectDropdown,
} from "../../ui/dropdown_select.js";
import {
  createFaderOutput,
  getOutputOrder,
  outputField,
  outputForField,
} from "../../../core/fader_outputs.js";
import {
  controlsEqual,
  primaryControlMapping,
} from "../../../core/control_mapping.js";
import { getFaderModifiers } from "../../../core/fader_modifiers.js";
import { readOutputAddress, renderLedModeDropdown, showOutputAddress } from "./led_feedback_editor.js";
import { bindFaderAddMenu, createFaderListDrag } from "./fader_list_drag.js";

const icon = (paths) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
const icons = {
  Feedback: icon('<path d="M20 7H8l4-4M8 7l4 4M4 17h12l-4-4m4 4-4 4"/>'),
  Led: icon(
    '<path d="M9 18h6m-6 3h6M8 14a6 6 0 1 1 8 0c-1 1-1 2-1 3H9c0-1 0-2-1-3Z"/>',
  ),
  remove: icon('<path d="m6 6 12 12M18 6 6 18"/>'),
  lock: icon(
    '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  ),
};

export function createFaderOutputs({
  elements,
  editorState,
  getConfigBinding,
  lifetime,
  startAuxLearn,
  syncFeedbackOutputUi,
  labelForMidiDevice,
  listState,
  t,
}) {
  const rows = new Map();
  let owner = null;
  let localeRevision = 0;
  const locked = () =>
    Boolean(editorState.learnField || editorState.transferPrompt);
  const drag = createFaderListDrag({
    container: elements.bindingConfigOutputsList,
    rowSelector: "[data-output-id]",
    gripSelector: "[data-output-grip]",
    getId: (row) => row.dataset.outputId,
    move: (id, index) => moveOutput(id, getOutputOrder(getConfigBinding())[index]),
    getOrder: () => getOutputOrder(getConfigBinding()),
    afterKeyboardMove: (id) => rows.get(id)?.grip.focus(),
    locked,
    lifetime,
  });
  const label = (kind) =>
    t(kind === "Led" ? "bindings.ledOutput" : "bindings.feedbackOutput");
  const option = (text, value) => {
    const element = document.createElement("option");
    element.textContent = text;
    element.value = value;
    return element;
  };
  const defaults = (binding) => [
    {
      id: "default-feedback",
      kind: "Feedback",
      control: binding.indicator_control || primaryControlMapping(binding),
      enabled: binding.feedback_enabled !== false,
      permanent: true,
    },
    {
      id: "default-led",
      kind: "Led",
      control: binding.led_enabled
        ? binding.led_control
        : binding.indicator_control || primaryControlMapping(binding),
      enabled: true,
      feedback_mode: binding.feedback_mode || "FollowValue",
      permanent: true,
    },
  ];
  const outputs = (binding) => [
    ...defaults(binding),
    ...(binding.additional_outputs || []),
  ];

  // Permanent controls keep their original event listeners and return to their own section on disposal.
  const restoreControls = [];
  function borrowControl(node, prepend = false) {
    const home = node.parentElement;
    restoreControls.push(() => prepend ? home.prepend(node) : home.append(node));
    return node;
  }

  function disposeOutputs() {
    drag.cancel();
    for (const restore of restoreControls) restore();
    restoreControls.length = 0;
    for (const { row } of rows.values()) row.remove();
    rows.clear();
    owner = null;
  }

  function incompleteNumberField() {
    const focused = document.activeElement;
    if (!focused?.matches("[data-output-channel], [data-output-control]")) return null;
    return focused.value === "" || !focused.validity.valid ? focused : null;
  }

  function syncRow(output, binding, editingField = null) {
    const entry = rows.get(output.id);
    if (!entry) return;
    const { type, channel, control, mode, dropdowns, fields, summary } =
      entry;
    const mapping = output.control;
    if (output.permanent) {
      fields.title =
        output.kind === "Led"
          ? elements.bindingConfigLedHelp?.textContent ||
            t("bindings.ledOutputHelp")
          : t("bindings.feedbackOutputHelp");
    }
    if (type) {
      const meter = mapping.msg_type === "ChannelPressure",
        pitch = mapping.msg_type === "PitchBend";
      type.value = output.enabled === false ? "Disabled" : mapping.msg_type;
      showOutputAddress(channel, control, mapping.msg_type, mapping.channel, mapping.controller, editingField);
      channel.disabled = locked() || !output.enabled || meter;
      control.disabled = locked() || !output.enabled || pitch;
      control.previousElementSibling.textContent = t(
        meter ? "bindings.ledMeterStrip" : "bindings.indicatorControl",
      );
      const values = [
        ...(binding.feedback_enabled !== false
          ? [binding.indicator_control || primaryControlMapping(binding)]
          : []),
        ...(binding.additional_outputs || [])
          .filter((item) => item.kind === "Feedback" && item.enabled)
          .map((item) => item.control),
        ...getFaderModifiers(binding).map((modifier) => modifier.control),
      ];
      const conflict =
        output.kind === "Led" &&
        output.enabled &&
        values.some((other) => controlsEqual(mapping, other));
      fields.title = t(
        conflict
          ? "bindings.ledOutputConflict"
          : output.kind === "Led"
            ? "bindings.ledOutputHelp"
            : "bindings.feedbackOutputHelp",
      );
      control.setAttribute("aria-invalid", String(conflict));
    }
    if (mode) {
      mode.value = output.feedback_mode;
      mode.disabled = locked();
    }
    const device = summary.querySelector(".binding-config-midi-device"),
      address = summary.querySelector(".binding-config-midi-control");
    device.textContent =
      labelForMidiDevice(mapping?.device_id || binding.device_id) ||
      mapping?.device_id ||
      binding.device_id;
    address.textContent = !output.enabled
      ? t("bindings.feedbackDisabled")
      : output.permanent && output.kind === "Led" && !binding.led_enabled
        ? t("bindings.ledExistingFeedback")
        : !mapping
          ? t("bindings.ledAutomatic")
          : mapping.msg_type === "ChannelPressure"
            ? `${t("bindings.ledMeterStrip")} ${mapping.controller + 1}`
            : `Ch ${mapping.channel} ${mapping.msg_type === "PitchBend" ? "Pitch Bend" : mapping.msg_type === "Note" ? "Note" : "CC"}${mapping.msg_type === "PitchBend" ? "" : ` ${mapping.controller}`}`;
    summary.title = `${device.textContent} — ${address.textContent}`;
    for (const [select, dropdown] of dropdowns) {
      select.disabled = locked();
      dropdown.button.disabled = select.disabled;
      if (entry.displayValues.get(select) === select.value) continue;
      entry.displayValues.set(select, select.value);
      if (select === mode) renderLedModeDropdown(dropdown, select, t);
      else renderNativeSelectDropdown({ entry: dropdown, selectEl: select });
    }
    if (mode && output.permanent)
      renderLedModeDropdown(listState.feedbackModeDropdown, mode, t);
    const active =
      editorState.learnField ===
      (output.id === "default-feedback"
        ? "indicator_control"
        : output.id === "default-led"
          ? "led_control"
          : outputField(output.id));
    entry.learn.disabled = Boolean(
      editorState.transferPrompt || (editorState.learnField && !active),
    );
    entry.learn.classList.toggle("is-learning", active);
    entry.learn.title = t(active ? "bindings.listening" : "common.learn");
    entry.grip.disabled = locked();
    entry.remove.disabled = locked() || output.permanent;
  }

  function createFields(output) {
    const fields = document.createElement("div");
    fields.className = "binding-config-output-fields";
    if (output.permanent) {
      if (output.kind === "Led")
        fields.classList.add("binding-config-led-fields");
      const controls =
        output.kind === "Led"
          ? [
              elements.bindingConfigLedMsgType,
              elements.bindingConfigLedChannel,
              elements.bindingConfigLedController,
            ]
          : [
              elements.bindingConfigFeedbackMsgType,
              elements.bindingConfigFeedbackChannel,
              elements.bindingConfigFeedbackController,
            ];
      fields.append(...controls.map((control) => borrowControl(control.closest("label"))));
      return { fields };
    }
    fields.innerHTML = `
      <label class="binding-config-indicator-field"><span></span><select class="binding-config-light-select" data-output-type></select></label>
      <label class="binding-config-indicator-field"><span></span><input type="number" min="1" max="16" step="1" data-output-channel /></label>
      <label class="binding-config-indicator-field"><span></span><input type="number" min="0" max="127" step="1" data-output-control /></label>`;
    const type = fields.querySelector("select"),
      channel = fields.querySelector("[data-output-channel]"),
      control = fields.querySelector("[data-output-control]");
    const lastType = output.kind === "Led" ? "ChannelPressure" : "PitchBend";
    type.append(option("", "Disabled"), option("Note", "Note"), option("CC", "ControlChange"), option("", lastType));
    return { fields, type, channel, control };
  }

  function localizeRow(entry, output) {
    const { row, grip, remove, learn, mode, type, channel, control, dropdowns } = entry;
    row.querySelector("strong").textContent = label(output.kind);
    grip.title = t("bindings.reorderOutput");
    grip.setAttribute("aria-label", grip.title);
    remove.title = t(output.permanent ? "bindings.defaultOutput" : "bindings.removeOutput");
    remove.setAttribute("aria-label", remove.title);
    if (output.id !== "default-feedback") learn.setAttribute("aria-label", t("common.learn"));
    if (type) {
      for (const [field, key] of [
        [type, "bindings.indicatorType"], [channel, "bindings.indicatorChannel"], [control, "bindings.indicatorControl"],
      ]) {
        field.previousElementSibling.textContent = t(key);
        field.setAttribute("aria-label", t(key));
      }
      dropdowns.get(type).button.title = t("bindings.indicatorType");
      type.options[0].textContent = t("bindings.feedbackDisabled");
      type.options[3].textContent = t(output.kind === "Led" ? "bindings.ledMackieMeter" : "bindings.pitchBend");
    }
    if (mode && !output.permanent) {
      mode.setAttribute("aria-label", t("bindings.feedbackMode"));
      mode.options[0].textContent = t("bindings.followValue");
      mode.options[1].textContent = t("bindings.audioReactive");
      mode.options[2].textContent = t("bindings.alwaysOn");
    }
    entry.localeRevision = localeRevision;
    entry.displayValues.clear();
  }

  function createRow(output) {
    const row = document.createElement("div");
    row.className = "binding-config-modifier-row binding-config-output-row";
    row.dataset.outputId = output.id;
    row.innerHTML = `<button type="button" class="binding-config-modifier-grip" data-output-grip><span class="drag-grip" aria-hidden="true"></span></button>
      <span class="binding-config-modifier-icon binding-config-output-icon" aria-hidden="true"></span>
      <div class="binding-config-modifier-copy"><strong></strong><span class="binding-config-modifier-mapping binding-config-midi-stack"><span class="binding-config-midi-device"></span><span class="binding-config-midi-control"></span></span></div>
      <div data-output-fields></div>
      <div class="binding-config-output-mode"></div>
      <button type="button" class="binding-config-button binding-config-button--primary binding-config-icon-button" data-output-learn></button>
      <button type="button" class="binding-config-button binding-config-button--secondary binding-config-icon-button" data-output-remove></button>`;
    row.querySelector(".binding-config-output-icon").innerHTML =
      icons[output.kind];
    const grip = row.querySelector("[data-output-grip]"),
      remove = row.querySelector("[data-output-remove]");
    remove.innerHTML = output.permanent ? icons.lock : icons.remove;
    let learn = row.querySelector("[data-output-learn]");
    learn.innerHTML = elements.bindingConfigFeedbackLearn?.innerHTML || "";
    if (output.id === "default-feedback") {
      learn.replaceWith(borrowControl(elements.bindingConfigFeedbackLearn, true));
      learn = elements.bindingConfigFeedbackLearn;
    }
    const dropdowns = new Map();
    let mode = null;
    if (output.kind === "Led") {
      const root = row.querySelector(".binding-config-output-mode");
      if (output.permanent) {
        mode = elements.bindingConfigFeedbackMode;
        root.append(borrowControl(mode), borrowControl(listState.feedbackModeDropdown.root));
      } else {
        mode = document.createElement("select");
        mode.className = "binding-config-light-select";
        mode.dataset.outputMode = "true";
        mode.append(option("", "FollowValue"), option("", "AudioReactive"), option("", "AlwaysOn"));
        root.appendChild(mode);
        dropdowns.set(
          mode,
          createSelectDropdownShell({
            selectEl: mode,
            rootClass: "binding-config-light-dropdown settings-select-dropdown",
            title: t("bindings.feedbackMode"),
            preferUp: true,
          }),
        );
      }
    } else if (output.permanent) {
      row
        .querySelector(".binding-config-output-mode")
        .append(borrowControl(elements.bindingConfigFeedbackClear));
    }
    const fields = createFields(output);
    row.querySelector("[data-output-fields]").replaceWith(fields.fields);
    if (fields.type)
      dropdowns.set(
        fields.type,
        createSelectDropdownShell({
          selectEl: fields.type,
          rootClass: "binding-config-light-dropdown settings-select-dropdown",
          title: t("bindings.indicatorType"),
          preferUp: true,
        }),
      );
    const entry = {
      row,
      kind: output.kind,
      displayValues: new Map(),
      ...fields,
      mode,
      dropdowns,
      remove,
      grip,
      learn,
      summary: row.querySelector(".binding-config-modifier-mapping"),
    };
    rows.set(output.id, entry);
    return entry;
  }

  function renderOutputs(binding) {
    const list = elements.bindingConfigOutputsList;
    if (!list) return;
    const scroll = list.scrollTop;
    const focused = owner === binding && list.contains(document.activeElement) ? document.activeElement : null;
    const editingField = owner === binding ? incompleteNumberField() : null;
    if (binding !== owner) disposeOutputs();
    else drag.cancel();
    owner = binding;

    const items = new Map();
    for (const output of outputs(binding)) {
      if (!items.has(output.id)) items.set(output.id, output);
    }
    for (const [id, entry] of rows) {
      if (entry.kind === items.get(id)?.kind) continue;
      entry.row.remove();
      rows.delete(id);
    }
    let next = list.firstElementChild;
    for (const id of getOutputOrder(binding)) {
      const output = items.get(id);
      const entry = rows.get(id) || createRow(output);
      if (entry.localeRevision !== localeRevision) localizeRow(entry, output);
      // The feedback editor sets these layout classes when it synchronizes the permanent LED fields.
      if (id === "default-led") entry.fields.classList.remove("is-automatic", "is-existing");
      if (entry.row !== next) list.insertBefore(entry.row, next);
      next = entry.row.nextElementSibling;
      syncRow(output, binding, editingField);
    }
    if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
    list.scrollTop = scroll;
    if (elements.bindingConfigOutputAdd) elements.bindingConfigOutputAdd.disabled = locked();
  }

  function updateOutputLearnUi(committedField = null) {
    const binding = getConfigBinding();
    if (!binding) return;
    const focused = incompleteNumberField();
    for (const output of outputs(binding)) syncRow(output, binding, focused === committedField ? null : focused);
    if (elements.bindingConfigOutputAdd)
      elements.bindingConfigOutputAdd.disabled = locked();
  }

  function removeOutput(id) {
    const binding = getConfigBinding();
    if (
      !binding ||
      locked() ||
      !binding.additional_outputs?.some((output) => output.id === id)
    )
      return;
    binding.additional_outputs = binding.additional_outputs.filter(
      (output) => output.id !== id,
    );
    binding.output_order = getOutputOrder(binding);
    editorState.acceptedTransfers.delete(outputField(id));
    renderOutputs(binding);
    syncFeedbackOutputUi(binding);
  }

  function update(event) {
    if (locked()) return;
    // Allow an unfinished numeric edit; normalize it when the field is committed.
    if (event.type === "input" && (event.target.value === "" || !event.target.validity?.valid)) return;
    const row = event.target.closest("[data-output-id]");
    const binding = getConfigBinding(),
      output = outputForField(binding, outputField(row?.dataset.outputId));
    if (output && event.target.matches("select, input")) {
      const entry = rows.get(output.id),
        oldType = output.control.msg_type;
      output.enabled = entry.type.value !== "Disabled";
      if (output.enabled) output.control.msg_type = entry.type.value;
      Object.assign(output.control, readOutputAddress(
        output.control.msg_type, entry.channel.value, entry.control.value, oldType, binding.control?.channel,
      ));
      if (entry.mode) output.feedback_mode = entry.mode.value;
      syncFeedbackOutputUi(binding);
    }
    updateOutputLearnUi(event.type === "change" ? event.target : null);
  }

  function moveOutput(fromId, toId) {
    const binding = getConfigBinding();
    if (!binding || locked()) return;
    const order = getOutputOrder(binding),
      from = order.indexOf(fromId),
      to = order.indexOf(toId);
    if (from < 0 || to < 0 || from === to) return;
    order.splice(to, 0, order.splice(from, 1)[0]);
    binding.output_order = order;
    binding.additional_outputs?.sort(
      (a, b) => order.indexOf(a.id) - order.indexOf(b.id),
    );
    renderOutputs(binding);
  }

  function bindOutputsUi() {
    lifetime.listen(window, "midimaster:locale-changed", () => { localeRevision += 1; });
    const closeMenu = bindFaderAddMenu(lifetime, elements.bindingConfigOutputAdd, elements.bindingConfigOutputMenu);
    lifetime.listen(elements.bindingConfigOutputMenu, "click", (event) => {
      const kind =
          event.target.closest("[data-output-kind]")?.dataset.outputKind,
        binding = getConfigBinding();
      if (!kind || !binding || locked()) return;
      const output = createFaderOutput(binding, kind);
      if (!output) return;
      (binding.additional_outputs ||= []).push(output);
      closeMenu();
      renderOutputs(binding);
      rows.get(output.id)?.row.scrollIntoView({ block: "nearest" });
    });
    lifetime.listen(elements.bindingConfigOutputsList, "click", (event) => {
      const row = event.target.closest("[data-output-id]");
      if (!row || locked()) return;
      const id = row.dataset.outputId;
      if (event.target.closest("[data-output-remove]"))
        removeOutput(id);
      else if (event.target.closest("[data-output-learn]")) {
        startAuxLearn(id === "default-led" ? "led_control" : outputField(id));
      }
      updateOutputLearnUi();
    });
    lifetime.listen(elements.bindingConfigOutputsList, "change", update);
    lifetime.listen(elements.bindingConfigOutputsList, "input", update);
    drag.bind();
  }
  return { renderOutputs, bindOutputsUi, updateOutputLearnUi, disposeOutputs };
}
