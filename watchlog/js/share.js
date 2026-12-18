// Adding by link: something shared to Watchlog from a streaming app (Android,
// or Chrome/Edge on a PC), or a link pasted into the Add search box.

import { hasIds, parseShared } from './links.js';
import { resolveShared } from './resolve.js';
import { store } from './store.js';
import { newEntry, openAdd } from './add.js';
import { openDetail } from './detail.js';
import { toast, todayISO } from './util.js';
import { progressLabel, tracksTime } from './model.js';

const WHERE_FOR = {
  Netflix: 'Netflix', Crunchyroll: 'Crunchyroll', 'Prime Video': 'Prime Video', 'Disney+': 'Disney+',
  JioHotstar: 'JioHotstar', 'Apple TV+': 'Apple TV+', SonyLIV: 'SonyLIV', Zee5: 'Zee5',
};

let running = null;

/** Read the share fields from the address Watchlog was opened with, then tidy the address. */
export function takeSharedFromAddress() {
  if (!/\/share-target\/?$/.test(location.pathname)) return null;
  const p = new URLSearchParams(location.search);
  const data = { title: p.get('title') || '', text: p.get('text') || '', url: p.get('url') || '' };
  history.replaceState(null, '', new URL('./', location.href.replace(/share-target\/?.*$/, '')).pathname);
  return data.title || data.text || data.url ? data : null;
}

/**
 * Look up what was shared or pasted and open it: the title itself when we're
 * sure, otherwise the Add sheet with the name filled in.
 * Returns false only when nothing usable was found.
 */
export async function openFromShare(data, { fromAdd = false } = {}) {
  const parsed = parseShared(data);
  if (!parsed.query && !hasIds(parsed)) {
    if (!fromAdd) {
      openAdd();
      toast("Couldn't find a title in what was shared. Search for it instead.");
    }
    return false;
  }
  running?.abort();
  const mine = new AbortController();
  running = mine;
  if (!fromAdd) toast(`Looking up ${parsed.query ? `“${parsed.query}”` : 'that link'}…`, { ms: 2500 });
  let res;
  try {
    res = await resolveShared(parsed, mine.signal);
  } catch (e) {
    if (e.name === 'AbortError') return true;
    res = { match: null, confident: false, kind: parsed.kind || 'series', query: parsed.query, progress: null };
  }
  if (mine !== running) return true;
  running = null;

  if (res.match && res.confident) {
    await openMatch(res, parsed);
    return true;
  }
  if (!res.query) {
    if (fromAdd) return false;
    openAdd(res.kind);
    toast("Couldn't work out which title that link is. Search for it by name.");
    return true;
  }
  openAdd(res.kind, { query: res.query, note: 'Not sure which one the link meant. Pick it below.' });
  return true;
}

async function openMatch({ match, progress }, parsed) {
  const where = WHERE_FOR[parsed.service] || '';
  const have = store.findBySource(match.source);
  if (have) {
    if (progress && !tracksTime(have) && have.status !== 'completed') {
      const updated = {
        ...have,
        progress: { season: progress.season, episode: progress.episode, time: 0 },
        status: 'watching',
        startedAt: have.startedAt || todayISO(),
        where: have.where || where,
      };
      await store.save(updated);
      openDetail(updated.id);
      toast(`Updated: now on ${progressLabel(updated)}`);
    } else {
      openDetail(have.id);
      toast('Already in your list');
    }
    return;
  }
  const entry = newEntry(match);
  if (progress) {
    entry.progress = { season: progress.season, episode: progress.episode, time: 0 };
    entry.status = 'watching';
  }
  if (where) entry.where = where;
  openDetail(entry, { isNew: true });
}
