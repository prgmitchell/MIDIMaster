import { APPEARANCE_RANGES } from "../fields.js";
import {
  resolveAppearance,
  appearanceBackgroundGlowValue,
  normalizeAppearanceSettings,
  toBackendAppearanceSettings,
  applyAppearancePatch,
  defaultAppearanceSettings,
} from "../../../app/appearance.js";
import { appearanceColorControlValue } from "../appearance_controls.js";

/** appearance editor workflow. */
export function createAppearanceEditor({
  appearanceColorControlIntensity,
  appearanceColorControls,
  appearanceEl,
  appendSvgIcon,
  currentAppearance,
  invoke,
  renderAppearancePresets,
  setAppearanceState,
  sliderFillPercent,
  syncRange,
  t,
}) {
  function renderThemeColorControls(appearance) {
    const container = appearanceEl("appearance-theme-colors");
    if (!container) return;
    const resolved = resolveAppearance(appearance, { matchMediaSource: window });
    container.replaceChildren();
    appearanceColorControls.forEach((control) => {
      const value = appearanceColorControlValue(control, appearance, resolved);
      const name = t(control.labelKey);
      const card = appearanceEl("appearance-token-card-template").content.firstElementChild.cloneNode(true);
      card.style.setProperty("--theme-color", value);
      card.querySelector(".appearance-token-color-label").textContent = name;
      const edit = card.querySelector(".appearance-token-color-edit");
      edit.dataset.appearanceColorTrigger = control.target;
      edit.dataset.appearanceColorName = name;
      if (control.token) edit.dataset.appearanceToken = control.token;
      edit.setAttribute("aria-label", t("settings.appearance.themeColorValue", { name, color: value }));
      appendSvgIcon(edit, ["M12 20h9", "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"]);
      const swatches = card.querySelector(".appearance-token-swatches");
      const presetSwatches = control.swatches;
      const hasCurrentSwatch = presetSwatches.some((color) => color.toLowerCase() === value.toLowerCase());
      const displaySwatches = hasCurrentSwatch
        ? presetSwatches
        : [value, ...presetSwatches.filter((color) => color.toLowerCase() !== value.toLowerCase())].slice(
            0,
            6,
          );
      displaySwatches.forEach((color) => {
        const swatch = document.createElement("button");
        swatch.type = "button";
        swatch.className = "appearance-token-swatch";
        swatch.dataset.appearanceOptionSwatch = color;
        swatch.dataset.appearanceColorRole = control.target;
        if (control.token) swatch.dataset.appearanceToken = control.token;
        swatch.style.setProperty("--swatch-color", color);
        const selected = color.toLowerCase() === value.toLowerCase();
        swatch.classList.toggle("selected", selected);
        swatch.setAttribute("aria-label", t("settings.appearance.themeColorValue", { name, color }));
        swatch.setAttribute("aria-pressed", String(selected));
        swatches.appendChild(swatch);
      });

      const intensity = appearanceColorControlIntensity(control, appearance);
      const intensityInput = card.querySelector("input");
      intensityInput.value = String(intensity);
      intensityInput.dataset.appearanceIntensityToken = control.intensityToken;
      intensityInput.setAttribute("aria-label", `${name} ${t("settings.appearance.intensity")}`);
      intensityInput.style.setProperty("--range-fill", `${sliderFillPercent(intensityInput, intensity)}%`);
      card.querySelector(".appearance-token-intensity-value").textContent = `${intensity}%`;
      container.appendChild(card);
    });
  }

  function syncAppearanceControls(appearanceOverride = null) {
    const appearance = setAppearanceState(appearanceOverride || currentAppearance(), {
      apply: Boolean(appearanceOverride),
    });
    renderAppearancePresets(appearance);
    renderThemeColorControls(appearance);
    for (const { id, key, unit } of APPEARANCE_RANGES) {
      const value = key === "backgroundGlow" ? appearanceBackgroundGlowValue(appearance) : appearance[key];
      syncRange(appearanceEl(id), appearanceEl(id + "-value"), value, unit);
    }
    return appearance;
  }

  async function persistAppearanceSettings(appearance = currentAppearance()) {
    const normalized = normalizeAppearanceSettings(appearance);
    try {
      const saved = await invoke("update_appearance_settings", {
        appearance: toBackendAppearanceSettings(normalized),
      });
      if (saved) {
        syncAppearanceControls(saved);
      }
    } catch (error) {
      console.error("Failed to update appearance settings", error);
    }
  }

  function applyAppearanceUpdate(patch, { persist = false, render = true } = {}) {
    const current = currentAppearance();
    const mergedPatch = patch?.tokens
      ? { ...patch, tokens: { ...(current.tokens || {}), ...(patch.tokens || {}) } }
      : patch;
    const next = applyAppearancePatch(current, mergedPatch, { t });
    if (render) {
      syncAppearanceControls(next);
    } else {
      setAppearanceState(next);
    }
    if (persist) {
      persistAppearanceSettings(next);
    }
  }

  function selectCustomAppearanceTheme(id) {
    const current = currentAppearance();
    const theme = current.customThemes.find((item) => item.id === id);
    if (!theme) return current;
    return normalizeAppearanceSettings({
      ...current,
      ...theme,
      activeThemeId: theme.id,
      tokens: current.tokens,
    });
  }

  async function deleteCustomAppearanceTheme(id) {
    const current = currentAppearance();
    const themeId = String(id || current.activeThemeId || "").trim();
    if (!themeId) return;
    const remainingThemes = current.customThemes.filter((theme) => theme.id !== themeId);
    if (remainingThemes.length === current.customThemes.length) return;
    const next =
      current.activeThemeId === themeId
        ? normalizeAppearanceSettings({
            ...defaultAppearanceSettings(),
            customThemes: remainingThemes,
          })
        : normalizeAppearanceSettings({
            ...current,
            customThemes: remainingThemes,
          });
    syncAppearanceControls(next);
    await persistAppearanceSettings(next);
  }

  return {
    syncAppearanceControls,
    persistAppearanceSettings,
    applyAppearanceUpdate,
    selectCustomAppearanceTheme,
    deleteCustomAppearanceTheme,
  };
}
