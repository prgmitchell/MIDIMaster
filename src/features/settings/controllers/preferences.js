import { applyAppearanceToDocument } from "../../../app/appearance.js";
import { PREFERENCE_TOGGLES, STARTUP_TOGGLES } from "../fields.js";
import {
  normalizeMidiDeviceInventorySettings,
  MIDI_DEVICE_INVENTORY_NOTICE_VERSION,
} from "../../../app/midi_device_inventory.js";

export async function resetAppData({ invoke, alerts, diagnosticError, t, browser = window }) {
  const title = t("settings.resetAppData");
  const confirmed = await alerts.showConfirm({
    title,
    message: t("settings.resetAppDataConfirmMessage"),
    confirmLabel: t("common.reset"),
    cancelLabel: t("common.cancel"),
    confirmVariant: "danger",
  });
  if (!confirmed) return;
  try {
    await invoke("reset_app_data");
  } catch (error) {
    diagnosticError("reset_app_data_failed", error);
    alerts.showAlert(t("settings.resetFailed", { message: String(error) }), title);
    return;
  }
  browser.localStorage.clear();
  browser.location.reload();
}

/** preferences workflow. */
export function createPreferences({
  applyTranslations,
  elements,
  i18n,
  languageOptions,
  renderSettingsSelectDropdown,
  renderUpdateUi,
  settingsStore,
  showSettingsAlert,
  t,
}) {
  function syncMidiDeviceInventoryToggle(current) {
    const inventory = normalizeMidiDeviceInventorySettings(current);
    elements.midiDeviceInventoryConsentToggle.checked =
      inventory.consent === "enabled" && inventory.noticeVersion >= MIDI_DEVICE_INVENTORY_NOTICE_VERSION;
  }

  function syncAppSettingsUI(nextSettings) {
    const merged = settingsStore.update(nextSettings);
    for (const { key, ref } of STARTUP_TOGGLES) {
      if (elements[ref]) elements[ref].checked = Boolean(merged[key]);
    }
    if (elements.languageSelect) {
      elements.languageSelect.value = normalizeLanguage(merged.language);
      renderSettingsSelectDropdown(elements.languageSelect);
    }
    syncMidiDeviceInventoryToggle(merged);
    renderUpdateUi();
  }

  function persistAppSettings({ previousSettings = null } = {}) {
    return settingsStore
      .persist({ previousSettings })
      .then((updated) => {
        syncAppSettingsUI(updated);
      })
      .catch((error) => {
        console.error("Failed to update app settings", error);
        syncAppSettingsUI(settingsStore.get());
        showSettingsAlert?.(
          t("dialogs.actionFailedTitle"),
          String(error || t("dialogs.actionFailedMessage")),
        );
      });
  }

  function normalizeLanguage(language) {
    const value = String(language || "en").trim();
    return languageOptions.some((option) => option.code === value) ? value : "en";
  }

  function populateLanguageSelect() {
    if (!elements.languageSelect || elements.languageSelect.options.length > 0) return;
    languageOptions.forEach((language) => {
      const option = document.createElement("option");
      option.value = language.code;
      option.textContent = language.label;
      elements.languageSelect.appendChild(option);
    });
  }

  async function loadAppSettings({ applyLocale = true } = {}) {
    try {
      const settings = await settingsStore.load();
      if (settings) {
        const next = settingsStore.get();
        applyAppearanceToDocument(next.appearance);
        if (applyLocale) {
          await i18n?.setLocale?.(next.language).catch((error) => {
            console.error("Failed to apply language setting", error);
          });
          applyTranslations();
        }
      }
      return settings || null;
    } catch (error) {
      console.error("Failed to load app settings", error);
      return null;
    }
  }

  function bindUi({ lifetime, invoke, ensureAutoUpdateCheck, onMidiDeviceInventoryConsentChanged }) {
    populateLanguageSelect();
    for (const { key, ref } of PREFERENCE_TOGGLES) {
      const input = elements[ref];
      lifetime.listen(input, "change", () => {
        const previousSettings = settingsStore.get();
        syncAppSettingsUI({ [key]: input.checked });
        persistAppSettings({ previousSettings });
        if (key === "autoCheckUpdates") ensureAutoUpdateCheck();
      });
    }
    if (elements.languageSelect) {
      lifetime.listen(elements.languageSelect, "change", async () => {
        const language = normalizeLanguage(elements.languageSelect.value);
        syncAppSettingsUI({ language });
        await i18n?.setLocale?.(language).catch((error) => {
          console.error("Failed to apply language setting", error);
        });
        applyTranslations();
        renderUpdateUi();
        persistAppSettings();
      });
    }
    if (elements.midiDeviceInventoryConsentToggle) {
      lifetime.listen(elements.midiDeviceInventoryConsentToggle, "change", async () => {
        const consent = elements.midiDeviceInventoryConsentToggle.checked ? "enabled" : "disabled";
        const previous = normalizeMidiDeviceInventorySettings(settingsStore.get());
        syncAppSettingsUI({
          midiDeviceInventoryConsent: consent,
          midiDeviceInventoryNoticeVersion: MIDI_DEVICE_INVENTORY_NOTICE_VERSION,
        });
        try {
          const updated = await invoke("update_midi_device_inventory_consent", {
            consent,
            noticeVersion: MIDI_DEVICE_INVENTORY_NOTICE_VERSION,
          });
          const normalized = normalizeMidiDeviceInventorySettings(
            updated || {
              consent,
              noticeVersion: MIDI_DEVICE_INVENTORY_NOTICE_VERSION,
            },
          );
          syncAppSettingsUI({
            midiDeviceInventoryConsent: normalized.consent,
            midiDeviceInventoryNoticeVersion: normalized.noticeVersion,
          });
          if (typeof onMidiDeviceInventoryConsentChanged === "function") {
            onMidiDeviceInventoryConsentChanged(normalized);
          }
        } catch (error) {
          console.error("Failed to update MIDI device inventory consent", error);
          syncAppSettingsUI({
            midiDeviceInventoryConsent: previous.consent,
            midiDeviceInventoryNoticeVersion: previous.noticeVersion,
          });
        }
      });
    }
  }

  return {
    bindUi,
    syncAppSettingsUI,
    persistAppSettings,
    normalizeLanguage,
    populateLanguageSelect,
    loadAppSettings,
  };
}
