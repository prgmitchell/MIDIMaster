import { createNavIndicator, selectPage } from "../features/ui/navigation.js";

export function createAppShell({
  appShell,
  sidebarNav,
  appPages,
  appNavItems,
  preparePage,
  lifetime,
}) {
  const indicator = createNavIndicator(sidebarNav, "sidebar", lifetime);
  const busyReasons = new Set();

  function setInteractionBusy(reason, busy) {
    if (busy) busyReasons.add(reason);
    else busyReasons.delete(reason);
    if (appShell) {
      appShell.inert = busyReasons.size > 0;
      if (appShell.inert) appShell.setAttribute("aria-busy", "true");
      else appShell.removeAttribute("aria-busy");
    }
  }

  async function switchAppPage(page) {
    const nextPage = String(page || "bindings");
    const currentPage = appPages.find((panel) => panel.classList.contains("active"))?.dataset?.pagePanel || "bindings";
    if (currentPage === nextPage) {
      return;
    }
    selectPage(nextPage, appNavItems, "page", appPages, "pagePanel");
    indicator.schedule();
    await preparePage?.(nextPage, currentPage);
  }

  return {
    setInteractionBusy,
    scheduleSidebarNavIndicatorSync: indicator.schedule,
    switchAppPage,
  };
}
