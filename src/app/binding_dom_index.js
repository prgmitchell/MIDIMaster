export function createBindingDomIndex() {
  let byBindingId = new Map();
  let targetIndex = null;
  const matchCache = new Map();

  function invalidate() {
    targetIndex = null;
    matchCache.clear();
  }

  function get(id) {
    return byBindingId.get(String(id ?? "")) ?? null;
  }

  // Hand the renderer the old rows without a DOM scan or a second map copy.
  function beginRender() {
    const previous = byBindingId;
    byBindingId = new Map();
    invalidate();
    return previous;
  }

  function register(id, refs) {
    byBindingId.set(String(id ?? ""), refs);
    if (targetIndex) invalidate();
  }

  function updateTarget(id, target) {
    const refs = get(id);
    if (refs) {
      refs.target = target;
      invalidate();
    }
  }

  function values() {
    return Array.from(byBindingId.values());
  }

  /** Integration identities can be indexed exactly. Other targets retain the
   * target core's fuzzy label rules; their results are cached only until rendered
   * rows or observed session/device/focus metadata change. Do not cache MIDI times.
   */
  function matchVolumeTargets(target, { targetsMatch, resolveTargetKey, metadata = [] }) {
    if (!target) return [];
    if (!targetIndex || targetIndex.targetsMatch !== targetsMatch ||
        targetIndex.resolveTargetKey !== resolveTargetKey ||
        metadata.length !== targetIndex.metadata.length ||
        metadata.some((value, index) => value !== targetIndex.metadata[index])) {
      const byKey = new Map();
      const byJson = new Map();
      const append = (map, key, entry) => {
        if (key == null) return;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(entry);
      };
      const entries = values();
      for (const entry of entries) {
        if (!entry.target) continue;
        append(byKey, resolveTargetKey(entry.target), entry);
        append(byJson, JSON.stringify(entry.target), entry);
      }
      targetIndex = { entries, byKey, byJson, metadata: [...metadata], targetsMatch, resolveTargetKey };
      matchCache.clear();
    }
    const json = JSON.stringify(target);
    if (matchCache.has(json)) return matchCache.get(json);
    let candidates = targetIndex.entries;
    if (target.Integration || target.integration) {
      // targetsMatch accepts exact JSON/key identity before it rejects integration
      // label fallback. Include keys from every target shape to retain that rule.
      const keyMatches = targetIndex.byKey.get(resolveTargetKey(target)) || [];
      const jsonMatches = targetIndex.byJson.get(json) || [];
      candidates = keyMatches;
      // Equal JSON usually also means equal keys. Preserve render order if
      // a target has no stable key or the two identity tests disagree.
      if (!keyMatches.length) candidates = jsonMatches;
      else if (jsonMatches.length) {
        const matches = new Set(keyMatches);
        for (const entry of jsonMatches) matches.add(entry);
        if (matches.size !== keyMatches.length) {
          candidates = targetIndex.entries.filter((entry) => matches.has(entry));
        }
      }
    }
    const matches = candidates.filter((entry) => entry.target && targetsMatch(entry.target, target));
    if (matchCache.size >= 256) matchCache.delete(matchCache.keys().next().value);
    matchCache.set(json, matches);
    return matches;
  }

  return {
    beginRender,
    register,
    updateTarget,
    get,
    values,
    volumeEntry(id) {
      const refs = get(id);
      return refs?.bindingId ? refs : null;
    },
    matchVolumeTargets,
    size: () => byBindingId.size,
  };
}
