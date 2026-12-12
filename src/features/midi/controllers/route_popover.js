import { closeOpenDropdowns, renderLabelWithBadges } from "../../ui/dropdown_badges.js";
import { routesFromResolvedPreferences } from "../route_policy.js";

/** route popover workflow. */
export function createRoutePopover({
  lifetime,
  connection,
  currentRoutesForSave,
  elements,
  desiredRoutes,
  discovery,
  refreshMidiDevices,
  renderRoutesPopover,
  resolveDesiredRouteSet,
  resolveMidiDeviceStatusPresentation,
  routeEditor,
  routeView,
  t,
}) {
  function discardRouteDrafts() {
    routeEditor.discard();
  }

  function closeRoutesPopover({ discard = true } = {}) {
    if (discard) discardRouteDrafts();
    if (routeView.routesPopoverEl) routeView.routesPopoverEl.classList.add("hidden");
    if (routeView.routesButtonEl) routeView.routesButtonEl.setAttribute("aria-expanded", "false");
    renderRouteStatus();
  }

  async function toggleRoutesPopover() {
    const opening = routeView.routesPopoverEl?.classList?.contains("hidden");
    if (!opening) {
      closeRoutesPopover();
      return;
    }
    const cachedResolution = resolveDesiredRouteSet(
      discovery.lastDeviceSnapshot,
      { routes: desiredRoutes(), configured: true },
      "route_editor_open_cached",
    );
    routeEditor.begin(routesFromResolvedPreferences(cachedResolution));
    if (routeView.routesPopoverEl) routeView.routesPopoverEl.classList.remove("hidden");
    if (routeView.routesButtonEl) routeView.routesButtonEl.setAttribute("aria-expanded", "true");
    renderRoutesPopover();

    void refreshMidiDevices({ force: true, reason: "route_editor_open" }).then((snapshot) => {
      if (routeView.routesPopoverEl?.classList?.contains("hidden") || routeEditor.isDirty()) return;
      const refreshedResolution = resolveDesiredRouteSet(
        snapshot,
        { routes: desiredRoutes(), configured: true },
        "route_editor_open_refreshed",
      );
      routeEditor.begin(routesFromResolvedPreferences(refreshedResolution));
      renderRoutesPopover();
    });
  }

  function bindRoutesPopover() {
    const { routesButtonEl, routesPopoverEl } = routeView;
    if (!routesButtonEl || !routesPopoverEl) return;
    routesButtonEl.replaceChildren(createRouteIcon("sliders"));
    lifetime.listen(routesButtonEl, "click", (event) => {
      event.stopPropagation();
      toggleRoutesPopover().catch(() => {});
    });
    lifetime.listen(routesPopoverEl, "click", (event) => event.stopPropagation());
    lifetime.listen(document, "click", (event) => {
      if (elements.midiInputStatus.contains(event.target) || elements.midiOutputStatus.contains(event.target)) return;
      closeOpenDropdowns({ except: null });
      if (!routesPopoverEl.classList.contains("hidden")) closeRoutesPopover();
    });
    lifetime.listen(window, "resize", syncRoutesPopoverPosition);
  }

  function syncRoutesButtonLabel() {
    if (!routeView.routesButtonEl) return;
    const count = currentRoutesForSave().filter((route) => route.enabled !== false).length;
    routeView.routesButtonEl.dataset.routeCount = count > 1 ? String(count) : "";
    routeView.routesButtonEl.classList.toggle("has-multiple-routes", count > 1);
    routeView.routesButtonEl.title = t("midi.routesCount", { count });
    routeView.routesButtonEl.setAttribute("aria-label", t("midi.routesCount", { count }));
  }

  function createRouteIcon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");

    const icons = {
      sliders: [
        "M4 21v-7",
        "M4 10V3",
        "M12 21v-9",
        "M12 8V3",
        "M20 21v-5",
        "M20 12V3",
        "M2 14h4",
        "M10 8h4",
        "M18 16h4",
      ],
      close: ["M18 6 6 18", "M6 6l12 12"],
      clock: ["M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z", "M12 7v5l3 2"],
      resync: ["M3 11a9 9 0 0 1 15-5l3 3", "M21 4v5h-5", "M21 13a9 9 0 0 1-15 5l-3-3", "M3 20v-5h5"],
      trash: ["M3 6h18", "M8 6V4h8v2", "M6 6l1 15h10l1-15", "M10 11v6", "M14 11v6"],
    };

    (icons[name] || icons.sliders).forEach((dValue) => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", dValue);
      svg.appendChild(path);
    });

    return svg;
  }

  function setIconButton(button, name) {
    button.replaceChildren(createRouteIcon(name));
  }

  function syncRoutesPopoverPosition() {
    if (!routeView.routesPopoverEl || !routeView.routesButtonEl) return;
    const rect = routeView.routesButtonEl.getBoundingClientRect();
    const viewportPadding = 16;
    const popoverWidth = routeView.routesPopoverEl.offsetWidth;
    const maxLeft = Math.max(viewportPadding, window.innerWidth - popoverWidth - viewportPadding);
    const left = Math.max(viewportPadding, Math.min(rect.left, maxLeft));
    routeView.routesPopoverEl.style.top = `${Math.round(rect.bottom + 8)}px`;
    routeView.routesPopoverEl.style.left = `${Math.round(left)}px`;
  }

  function renderDeviceStatus(root, kind) {
    if (!root) return;
    const displayEl = root.querySelector(".target-display");
    const presentation = resolveMidiDeviceStatusPresentation({
      routes: connection.connectedRoutes,
      kind,
      loading: discovery.initialDeviceLoadPending,
      translate: t,
    });
    const extraCount = Math.max(0, presentation.activeRoutes.length - 1);
    const additionalDevices = presentation.additionalDevices;
    const additionalDeviceList = additionalDevices.join(", ");
    const badges =
      extraCount > 0
        ? [
            {
              text: `+${extraCount}`,
              kind: "count",
              title: additionalDeviceList,
              ariaLabel: additionalDeviceList,
            },
          ]
        : [];
    renderLabelWithBadges(displayEl, {
      text: presentation.label,
      badges,
      truncate: true,
    });
    root.title = presentation.title;
    root.classList.toggle("device-loading", presentation.isLoading);
    root.classList.toggle("device-connected", presentation.activeRoutes.length > 0);
    root.classList.toggle(
      "device-unavailable",
      !presentation.isLoading && presentation.activeRoutes.length === 0,
    );
    root.classList.toggle("device-empty", !presentation.isLoading && presentation.activeRoutes.length === 0);
  }

  function renderRouteStatus() {
    renderDeviceStatus(elements.midiInputStatus, "input");
    renderDeviceStatus(elements.midiOutputStatus, "output");
    syncRoutesButtonLabel();
    if (
      routeView.routesPopoverEl &&
      !routeView.routesPopoverEl.classList.contains("hidden") &&
      !isRouteDropdownOpen()
    ) {
      renderRoutesPopover();
    }
  }

  function isRouteDropdownOpen() {
    return Boolean(routeView.routesPopoverEl?.querySelector?.(".midi-route-dropdown.open"));
  }

  return {
    discardRouteDrafts,
    closeRoutesPopover,
    setIconButton,
    syncRoutesPopoverPosition,
    bindRoutesPopover,
    renderRouteStatus,
  };
}
