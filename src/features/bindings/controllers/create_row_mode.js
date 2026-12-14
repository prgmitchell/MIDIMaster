import { createDropdownShell } from "../../ui/dropdown_select.js";
import { modeTooltip, effectiveIsButton, buttonModeValue } from "../shape_helpers.js";
import { renderLabelWithBadges } from "../../ui/dropdown_badges.js";
import { normalizeRelativeFormat } from "../../../core/binding_model.js";

/** create row mode workflow. */
export function createRowModeController({ bindingEdits, renderBindings, t }) {
  function createRowMode(binding) {
    const { root: modeDropdown, button: modeButton, display: modeDisplay, menu: modeMenu } = createDropdownShell({
      rootClass: "mode-dropdown",
      title: t("bindings.controlMode"),
      floating: { minHeight: 132, maxHeight: 240 },
    });

    const modeOptions = [
      { value: "fader_abs", label: t("bindings.absolute"), badge: t("bindings.fader"), title: "" },
      { value: "fader_rel", label: t("bindings.relative"), badge: t("bindings.fader"), title: "" },
      {
        value: "button_toggle",
        label: t("bindings.toggle"),
        badge: t("bindings.button"),
        title: modeTooltip("button_toggle"),
      },
      {
        value: "button_match",
        label: t("common.match"),
        badge: t("bindings.button"),
        title: modeTooltip("button_match"),
      },
    ];

    let modeValue = "fader_abs";
    if (effectiveIsButton(binding)) {
      modeValue = buttonModeValue(binding);
    } else if (binding.mode === "Relative") {
      modeValue = "fader_rel";
    }

    const renderModeLabel = (container, option) => {
      renderLabelWithBadges(container, {
        text: option?.label || "",
        badges: option?.badge ? [{ text: option.badge, kind: "neutral" }] : [],
        truncate: false,
      });
    };

    const applyModeSelection = async (nextModeValue) => {
      const draft = structuredClone(binding);
      if (nextModeValue === "button_toggle" || nextModeValue === "button_match") {
        const keepButtonAction = effectiveIsButton(draft) && draft.action !== "ToggleMute";
        draft.control_kind = "Button";
        if (!keepButtonAction) {
          draft.action = "ToggleMute";
        }
        draft.mute_behavior = nextModeValue === "button_match" ? "SetFromValue" : "ToggleOnPress";
        if (draft.mute_control && typeof draft.mute_control === "object") {
          draft.mute_control.mute_behavior = draft.mute_behavior;
        }
      } else {
        draft.control_kind = "Continuous";
        draft.mode = nextModeValue === "fader_rel" ? "Relative" : "Absolute";
        draft.relative_format = normalizeRelativeFormat(draft.relative_format);
        draft.action = "Volume";
      }

      await bindingEdits.save(binding, draft);
      renderBindings();
    };

    function appendOption(option) {
      const optionButton = document.createElement("button");
      optionButton.type = "button";
      optionButton.className = "target-option";
      if (option.value === modeValue) {
        optionButton.classList.add("selected");
      }
      const optionLabel = document.createElement("span");
      optionLabel.className = "target-label";
      renderModeLabel(optionLabel, option);
      if (option.title) {
        optionButton.title = option.title;
        optionButton.setAttribute("aria-label", option.title);
      }
      optionButton.appendChild(optionLabel);
      optionButton.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        modeDropdown.classList.remove("open");
        modeMenu.classList.add("hidden");
        modeButton.setAttribute("aria-expanded", "false");
        try {
          await applyModeSelection(option.value);
        } catch (error) {
          console.error("Failed to change binding mode:", error);
        }
      });
      modeMenu.appendChild(optionButton);
    }

    // Populate before the shell's click handler measures the floating menu.
    modeButton.addEventListener("click", () => modeOptions.forEach(appendOption), {
      capture: true,
      once: true,
    });

    const activeModeOption = modeOptions.find((option) => option.value === modeValue) || modeOptions[0];
    renderModeLabel(modeDisplay, activeModeOption);
    if (activeModeOption.title) {
      modeButton.title = activeModeOption.title;
      modeButton.setAttribute("aria-label", activeModeOption.title);
    }

    return modeDropdown;
  }

  return { createRowMode };
}
