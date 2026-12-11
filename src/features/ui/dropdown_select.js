import {
  closeOpenDropdowns,
  positionFloatingDropdownMenu,
  renderLabelWithBadges,
  wireDropdownToggle,
} from "./dropdown_badges.js";

let viewportListenersInstalled = false;
function repositionOpenDropdowns() {
  document.querySelectorAll(".target-dropdown.open").forEach((root) => {
    root.__positionDropdownMenu?.();
  });
}

export function createDropdownButton() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "target-button";

  const display = document.createElement("span");
  display.className = "target-display";

  const caret = document.createElement("span");
  caret.className = "caret";
  caret.textContent = "\u25be";

  button.appendChild(display);
  button.appendChild(caret);

  return { button, display };
}

export function createDropdownShell({ rootClass, title, floating, disabled = false, listbox = false }) {
  const root = document.createElement("div");
  root.className = ("target-dropdown " + rootClass).trim();
  const { button, display } = createDropdownButton();
  if (title !== undefined) button.title = title;
  button.disabled = disabled;
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");

  const menu = document.createElement("div");
  menu.className = "target-menu hidden";
  if (listbox) menu.setAttribute("role", "listbox");
  root.__positionDropdownMenu = () => {
    if (floating && !menu.classList.contains("hidden")) {
      positionFloatingDropdownMenu({ menu, trigger: button, ...floating });
    }
  };
  if (!disabled) wireDropdownToggle({ root, menu, trigger: button });
  root.append(button, menu);
  return { root, menu, display, button };
}

export function createSelectDropdownShell({ selectEl, rootClass = "", title = "Select", preferUp = false }) {
  if (!selectEl) return null;
  selectEl.classList.add("hidden");
  const entry = createDropdownShell({
    rootClass,
    title,
    floating: rootClass.split(/\s+/).includes("settings-select-dropdown") ? { preferUp } : null,
  });
  selectEl.insertAdjacentElement("afterend", entry.root);
  // A global callback per shell retains detached plugin panes indefinitely.
  // Delegate to connected, open menus so remounting does not grow listeners.
  if (!viewportListenersInstalled) {
    window.addEventListener("resize", repositionOpenDropdowns);
    window.addEventListener("scroll", repositionOpenDropdowns, true);
    viewportListenersInstalled = true;
  }

  return entry;
}

export function renderNativeSelectDropdown({
  entry,
  selectEl,
  fallbackText = "Select",
  closeDropdowns = () => closeOpenDropdowns({ except: null }),
  formatOptionText = (opt) => opt.textContent || "",
  getOptionBadges = () => [],
  getDisplayBadges = getOptionBadges,
  onOptionSelected = null,
  truncateMenuLabels = false,
  truncateDisplayLabel = true,
}) {
  if (!entry || !entry.menu || !entry.display || !selectEl) return;

  const options = Array.from(selectEl.options || []).filter((opt) => String(opt.value || "").trim());
  const selectedValue = String(selectEl.value || "");
  entry.menu.innerHTML = "";

  let activeOption = options.find((opt) => opt.value === selectedValue) || null;

  options.forEach((opt) => {
    const optionButton = document.createElement("button");
    optionButton.type = "button";
    optionButton.className = "target-option";
    if (opt.value === selectedValue) optionButton.classList.add("selected");

    const optionLabel = document.createElement("span");
    optionLabel.className = "target-label";
    renderLabelWithBadges(optionLabel, {
      text: formatOptionText(opt),
      badges: getOptionBadges(opt),
      truncate: truncateMenuLabels,
    });
    optionButton.appendChild(optionLabel);

    optionButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      selectEl.value = opt.value;
      selectEl.dispatchEvent(new Event("change", { bubbles: true }));
      if (typeof onOptionSelected === "function") {
        onOptionSelected(opt);
      }
      closeDropdowns();
    });

    entry.menu.appendChild(optionButton);
  });

  renderLabelWithBadges(entry.display, {
    text: activeOption ? formatOptionText(activeOption) : fallbackText,
    badges: activeOption ? getDisplayBadges(activeOption) : [],
    truncate: truncateDisplayLabel,
  });
}
