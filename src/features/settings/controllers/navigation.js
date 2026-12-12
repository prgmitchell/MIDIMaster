import { createNavIndicator, selectPage } from "../../ui/navigation.js";

export function createNavigation({
  elements,
  defaultSettingsSection,
  syncAppearanceControls,
  syncOsdAppearanceControls,
  lifetime,
  virtualAudio,
}) {
  const sidebar = elements.settingsPanel?.querySelector(".settings-sidebar");
  const indicator = createNavIndicator(sidebar, "settings", lifetime);

  function getActiveSettingsSection() {
    if (!elements.settingsPanel) return defaultSettingsSection;
    return (
      elements.settingsPanel.querySelector("[data-settings-section].active")?.dataset?.settingsSection ||
      defaultSettingsSection
    );
  }

  function openSettingsPanel() {
    if (!elements.settingsPanel) return;
    activateSettingsSection(getActiveSettingsSection(), { animate: false });
  }

  function activateSettingsSection(sectionName, options) {
    if (!elements.settingsPanel) return;
    const nextSection = String(sectionName || defaultSettingsSection);
    const navItems = Array.from(elements.settingsPanel.querySelectorAll("[data-settings-section]"));
    const panels = Array.from(elements.settingsPanel.querySelectorAll("[data-settings-panel]"));
    const hasPanel = panels.some((panel) => panel.dataset.settingsPanel === nextSection);
    const activeSection = hasPanel ? nextSection : defaultSettingsSection;

    selectPage(activeSection, navItems, "settingsSection", panels, "settingsPanel");
    virtualAudio.setActive(activeSection === "virtual-audio").catch(() => {});
    if (activeSection === "osd") {
      syncOsdAppearanceControls();
    } else if (activeSection === "appearance") {
      syncAppearanceControls();
    }
    indicator.schedule(options);
  }

  function bindUi() {
    const panel = elements.settingsPanel;
    if (!panel) return;
    activateSettingsSection(defaultSettingsSection);
    lifetime.listen(panel, "click", (event) => {
      const section = event.target.closest("[data-settings-section]");
      if (section && panel.contains(section)) activateSettingsSection(section.dataset.settingsSection);
    });
  }

  return {
    bindUi,
    openSettingsPanel,
    activateSettingsSection,
  };
}
