export function applyOsdAppearance(root, { style, opacity, scale }) {
  root.dataset.osdStyle = style;
  root.style.setProperty("--osd-opacity", String(opacity));
  root.style.setProperty("--osd-scale", String(scale));
}
