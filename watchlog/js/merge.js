// Combining two copies of the list (this device's and the synced one).
// Every entry carries `updatedAt`; for each title the most recent edit wins.
// Removed titles stay behind as small "tombstones" ({ id, deleted, updatedAt })
// so that a removal reaches your other devices too.

/** JSON with sorted keys, so equal entries always give equal text. */
export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** The version of one entry that should win. */
export function pickNewer(a, b) {
  if (!a) return b;
  if (!b) return a;
  const ta = a.updatedAt || 0;
  const tb = b.updatedAt || 0;
  if (ta !== tb) return ta > tb ? a : b;
  // Same timestamp: break the tie the same way on every device.
  return stableStringify(a) >= stableStringify(b) ? a : b;
}

export function mergeEntries(local, remote) {
  const byId = new Map(local.map((e) => [e.id, e]));
  for (const r of remote) byId.set(r.id, pickNewer(byId.get(r.id), r));
  return [...byId.values()];
}

export function sameEntries(a, b) {
  if (a.length !== b.length) return false;
  const seen = new Map(a.map((e) => [e.id, stableStringify(e)]));
  return b.every((e) => seen.get(e.id) === stableStringify(e));
}
