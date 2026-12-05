export function createAppShell({
  appShell,
  sidebarNav,
  appPages,
  appNavItems,
  preparePage,
}) {
  let sidebarNavIndicatorRaf = 0;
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

  function syncSidebarNavIndicator() {
    if (!sidebarNav) {
      return;
    }
    const indicator = sidebarNav.querySelector(".sidebar-nav-indicator");
    if (!indicator) {
      return;
    }
    const activeItem = appNavItems.find((item) => item.classList.contains("active"));
    if (!activeItem) {
      indicator.style.opacity = "0";
      return;
    }
    indicator.style.height = `${activeItem.offsetHeight}px`;
    indicator.style.transform = `translateY(${activeItem.offsetTop}px)`;
    indicator.style.opacity = "1";
  }

  function scheduleSidebarNavIndicatorSync() {
    if (sidebarNavIndicatorRaf) {
      cancelAnimationFrame(sidebarNavIndicatorRaf);
    }
    sidebarNavIndicatorRaf = requestAnimationFrame(() => {
      sidebarNavIndicatorRaf = 0;
      syncSidebarNavIndicator();
    });
  }

  async function switchAppPage(page) {
    const nextPage = String(page || "bindings");
    const currentPage = appPages.find((panel) => panel.classList.contains("active"))?.dataset?.pagePanel || "bindings";
    if (currentPage === nextPage) {
      return;
    }
    appPages.forEach((panel) => {
      const active = panel.dataset.pagePanel === nextPage;
      panel.classList.toggle("active", active);
      panel.classList.toggle("hidden", !active);
    });
    appNavItems.forEach((item) => {
      const active = item.dataset.page === nextPage;
      item.classList.toggle("active", active);
      if (active) {
        item.setAttribute("aria-current", "page");
      } else {
        item.removeAttribute("aria-current");
      }
    });
    scheduleSidebarNavIndicatorSync();
    await preparePage?.(nextPage);
  }

  return {
    setInteractionBusy,
    scheduleSidebarNavIndicatorSync,
    switchAppPage,
  };
}
