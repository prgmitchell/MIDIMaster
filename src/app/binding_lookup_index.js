export function createBindingLookupIndex(bindings = []) {
  const byId = new Map();
  const duplicates = new Map();

  (Array.isArray(bindings) ? bindings : []).forEach((binding) => {
    if (!binding) return;
    const id = String(binding.id);
    if (byId.has(id)) duplicates.set(id, binding);
    else byId.set(id, binding);
  });

  const findById = (id) => byId.get(String(id)) || null;
  return {
    findById,
    // Preserve the previous Map constructor's last-entry behavior for echo guards.
    findLastById: duplicates.size ? (id) => duplicates.get(String(id)) || findById(id) : findById,
  };
}
