export function integrationTarget(integration_id, kind, data) {
  return { Integration: { integration_id, kind, data } };
}

export function createTargetCatalog(id, icon) {
  function option(label, kind, data, buttonActions) {
    const target = integrationTarget(id, kind, data);
    return { label, icon_data: icon || null, ...(buttonActions ? { buttonActions } : {}), target };
  }
  function sections(items, section) {
    const current = items.find((item) => item.key === section);
    if (current) {
      const options = current.options();
      return options.length
        ? options
        : [
            {
              label: current.empty,
              kind: "placeholder",
              ghost: true,
              icon_data: icon || null,
              suppressUnavailableTag: true,
            },
          ];
    }
    return items
      .filter((item) => item.show !== false)
      .map((item) => ({
        label: item.label,
        nav: { section: item.key },
        description: item.description,
        tags: [String(item.options().length)],
        icon_data: icon || null,
      }));
  }
  return { option, sections };
}
