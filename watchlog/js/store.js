// The list in memory, backed by IndexedDB. Every change goes through here.

import { db } from './db.js';
import { pickNewer, stableStringify } from './merge.js';

const entries = new Map();
const subscribers = new Set();
const emit = (info) => { for (const fn of subscribers) fn(info); };
const nextStamp = (prev) => Math.max(Date.now(), (prev?.updatedAt || 0) + 1);

export const store = {
  async load() {
    for (const e of await db.all('entries')) entries.set(e.id, e);
  },

  subscribe(fn) {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  },

  /** Titles in the list (without removed ones). */
  list() {
    return [...entries.values()].filter((e) => !e.deleted);
  },

  /** Everything, including removal markers. Used by sync. */
  all() {
    return [...entries.values()];
  },

  get(id) {
    const e = entries.get(id);
    return e && !e.deleted ? e : null;
  },

  findBySource(source) {
    if (!source || source.name === 'manual' || source.id == null) return null;
    return this.list().find((e) => e.source?.name === source.name && String(e.source.id) === String(source.id)) || null;
  },

  async save(entry) {
    const saved = { ...entry, updatedAt: nextStamp(entries.get(entry.id)) };
    delete saved.deleted;
    entries.set(saved.id, saved);
    await db.put('entries', saved);
    emit({ local: true, id: saved.id });
    return saved;
  },

  /** Save many titles at once (one redraw, one sync). */
  async saveMany(list) {
    const saved = list.map((entry) => {
      const e = { ...entry, updatedAt: nextStamp(entries.get(entry.id)) };
      delete e.deleted;
      entries.set(e.id, e);
      return e;
    });
    await db.putMany('entries', saved);
    emit({ local: true });
    return saved;
  },

  /** Remove a title. Returns the removed entry so it can be restored. */
  async remove(id) {
    const prev = entries.get(id);
    if (!prev || prev.deleted) return null;
    const marker = { id, deleted: true, updatedAt: nextStamp(prev) };
    entries.set(id, marker);
    await db.put('entries', marker);
    emit({ local: true, id });
    return prev;
  },

  /** Take in entries from sync or a backup; only newer versions replace ours. */
  async applyRemote(list) {
    const changed = [];
    for (const incoming of list) {
      if (!incoming?.id) continue;
      const current = entries.get(incoming.id);
      if (current === incoming || pickNewer(current, incoming) !== incoming) continue;
      if (current && stableStringify(current) === stableStringify(incoming)) continue;
      entries.set(incoming.id, incoming);
      changed.push(incoming);
    }
    if (changed.length) {
      await db.putMany('entries', changed);
      emit({ local: false });
    }
    return changed.length;
  },
};
