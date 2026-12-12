export function createBindingLookupIndex(bindings = []) {
  const byId = new Map();
  const lastById = new Map();

  (Array.isArray(bindings) ? bindings : []).forEach((binding) => {
    if (!binding) return;
    const id = String(binding.id);
    if (!byId.has(id)) byId.set(id, binding);
    lastById.set(id, binding);
  });

  return {
    findById: (id) => byId.get(String(id)) || null,
    // Preserve the previous Map constructor's last-entry behavior for echo guards.
    findLastById: (id) => lastById.get(String(id)) || null,
  };
}
