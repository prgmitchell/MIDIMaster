import { getBindingTargets as getTargets } from "../../../core/binding_model.js";
import { isMacroTarget, isSoundboardTarget } from "../shape_helpers.js";

/** create row value workflow. */
export function createRowValueController({
  bindingInteractionTimes,
  bindingLastValues,
  buttonUsesPressReleaseCommand,
  buttonVisualActive,
  invoke,
  openConfigModal,
  pulseMomentaryValue,
  t,
}) {
  function createRowValue(binding, isButton, visualBehavior, volumeSlider, muteButton, isMuted) {
    const valueGroup = document.createElement("div");
    valueGroup.className = "binding-value-cell";
    if (isButton) {
      valueGroup.classList.add("binding-value-cell--button");
      const pulse = document.createElement("button");
      pulse.type = "button";
      pulse.className = "binding-momentary-value";
      const isStatefulButton = visualBehavior === "stateful";
      const isMomentaryPress = visualBehavior === "momentary";
      const usesPressReleaseCommand = buttonUsesPressReleaseCommand(binding);
      pulse.classList.add(
        "binding-button-value",
        isStatefulButton ? "binding-button-value--stateful" : "binding-button-value--momentary",
      );
      pulse.classList.toggle("is-active", buttonVisualActive(binding, { fallbackMuted: isMuted }));
      pulse.dataset.bindingId = binding.id;
      pulse.title = isStatefulButton ? t("bindings.toggleBinding") : t("bindings.triggerBinding");
      pulse.setAttribute("aria-label", pulse.title);

      const invokeButtonValue = (value) =>
        invoke("apply_binding_action", {
          bindingId: binding.id,
          action: binding.action || "Volume",
          value,
          silent: false,
          source: "ui_button",
        });

      const pressMomentary = async (event) => {
        event.preventDefault();
        if (pulse.__buttonPressed) return;
        pulse.__buttonPressed = true;
        bindingInteractionTimes[binding.id] = Date.now();
        pulse.classList.add("is-active");
        if (event.type === "pointerdown") {
          try {
            pulse.setPointerCapture?.(event.pointerId);
          } catch {}
        }
        try {
          await invokeButtonValue(1.0);
        } catch (err) {
          pulse.__buttonPressed = false;
          pulse.classList.remove("is-active");
          console.error("Failed to trigger binding:", err);
        }
      };

      const releaseMomentary = async () => {
        if (!pulse.__buttonPressed) return;
        pulse.__buttonPressed = false;
        pulse.classList.remove("is-active");
        try {
          await invokeButtonValue(0.0);
        } catch (err) {
          console.error("Failed to release binding:", err);
        }
      };

      if (isStatefulButton) {
        pulse.addEventListener("click", async () => {
          bindingInteractionTimes[binding.id] = Date.now();
          if (binding.action === "ToggleMute") {
            muteButton.click();
            return;
          }
          const currentlyOn = pulse.classList.contains("is-active");
          pulse.classList.toggle("is-active", !currentlyOn);
          bindingLastValues[binding.id] = currentlyOn ? 0.0 : 1.0;
          try {
            await invokeButtonValue(1.0);
          } catch (err) {
            pulse.classList.toggle("is-active", currentlyOn);
            bindingLastValues[binding.id] = currentlyOn ? 1.0 : 0.0;
            console.error("Failed to trigger toggle action:", err);
          }
        });
      } else if (usesPressReleaseCommand) {
        pulse.addEventListener("pointerdown", pressMomentary);
        for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
          pulse.addEventListener(event, releaseMomentary);
        }
        pulse.addEventListener("keydown", (event) => {
          if ((event.key === " " || event.key === "Enter") && !pulse.__buttonPressed) pressMomentary(event);
        });
        pulse.addEventListener("keyup", (event) => {
          if (event.key !== " " && event.key !== "Enter") return;
          event.preventDefault();
          releaseMomentary();
        });
      } else if (isMomentaryPress) {
        pulse.addEventListener("click", async () => {
          bindingInteractionTimes[binding.id] = Date.now();
          pulseMomentaryValue(pulse);
          try {
            await invokeButtonValue(1.0);
          } catch (err) {
            console.error("Failed to trigger binding:", err);
          }
        });
      }
      valueGroup.appendChild(pulse);
      const targets = getTargets(binding);
      function addEditorButton(kind, label, options) {
        valueGroup.classList.add("binding-value-cell--" + kind);
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "binding-macro-edit-button";
        if (kind === "soundboard") edit.classList.add("binding-soundboard-edit-button");
        edit.textContent = edit.title = label;
        edit.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          openConfigModal(binding.id, options);
        });
        valueGroup.appendChild(edit);
      }
      if (targets.some(isMacroTarget)) addEditorButton("macro", t("macro.edit"), { macroPage: true });
      if (targets.some(isSoundboardTarget)) addEditorButton("soundboard", t("soundboard.edit"), { soundboardPage: true });
      if (binding.action === "ToggleMute") {
        valueGroup.appendChild(muteButton);
      }
      return { valueGroup, valueButton: pulse };
    }
    const sliderWrap = document.createElement("div");
    sliderWrap.className = "binding-slider-wrap";
    const percent = document.createElement("span");
    percent.className = "binding-volume-percent";
    percent.textContent = Math.round((Number(volumeSlider.value) || 0) * 100) + "%";
    sliderWrap.appendChild(volumeSlider);
    valueGroup.append(sliderWrap, percent, muteButton);
    return { valueGroup, percent };
  }

  return { createRowValue };
}
