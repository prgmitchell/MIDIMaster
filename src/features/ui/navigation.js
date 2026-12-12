export function selectPage(name, items, itemKey, panels, panelKey) {
  for (const item of items) {
    const active = item.dataset[itemKey] === name;
    item.classList.toggle("active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  for (const panel of panels) {
    const active = panel.dataset[panelKey] === name;
    panel.classList.toggle("active", active);
    panel.classList.toggle("hidden", !active);
  }
}

// The app rail slides vertically. Inner navigation follows the full item, including scroll offsets.
export function createNavIndicator(sidebar, name, lifetime) {
  let frame = 0;
  function sync({ animate = true } = {}) {
    cancelAnimationFrame(frame);
    const indicator = sidebar?.querySelector(`.${name}-nav-indicator`);
    if (!indicator) return;
    const active = sidebar.querySelector(`.${name}-nav-item.active`);
    indicator.style.opacity = active ? "1" : "0";
    if (!active) return;
    if (name === "sidebar") {
      indicator.style.height = `${active.offsetHeight}px`;
      indicator.style.transform = `translateY(${active.offsetTop}px)`;
      return;
    }
    const parent = sidebar.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    indicator.style.width = `${rect.width}px`;
    indicator.style.height = `${rect.height}px`;
    const x = rect.left - parent.left + sidebar.scrollLeft;
    const y = rect.top - parent.top + sidebar.scrollTop;
    indicator.style.transform = `translate(${x}px, ${y}px)`;
    indicator.classList.toggle("is-ready", animate);
    if (!animate) frame = requestAnimationFrame(() => indicator.classList.add("is-ready"));
  }

  function schedule(options) {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => sync(options));
  }
  lifetime.listen(window, "resize", () => schedule());
  lifetime.onDispose(() => cancelAnimationFrame(frame));
  return { sync, schedule };
}
