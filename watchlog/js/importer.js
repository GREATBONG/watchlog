// Netflix import: read the history file on this device, find each title on
// TVmaze / AniList / Wikipedia, show what was found, and add the ones you keep.
// Only title names are looked up; the file itself never leaves the device.

import { closeSheet, openSheet } from './sheet.js';
import { icon } from './icons.js';
import { esc, fmtDate, toast } from './util.js';
import { store } from './store.js';
import { newEntry } from './add.js';
import { readNetflixHistory } from './netflix.js';
import { episodeByName, findByName } from './resolve.js';
import { loadDetails } from './lookup.js';
import { KINDS, STATUS_LABEL, afterEpisode, paintScrubs, posterHTML, progressLabel, tracksTime } from './model.js';
import { showPosters } from './posters.js';

const WATCHING_DAYS = 45; // watched within this many days → "Watching", otherwise "Left midway"

let root = null;
let fileText = '';
let state = null; // { profiles, items, rows: [{ item, plan, checked }], done, stopped, at, waiting }
let controller = null;

export async function openNetflixImport(file) {
  let text = '';
  try {
    text = await file.text();
  } catch {
    toast("Couldn't read that file.");
    return;
  }
  fileText = text;
  state = { profiles: [], items: [], rows: [], done: false, stopped: false, at: 0, waiting: '' };
  openSheet({
    render(d) {
      root = d;
      start();
    },
    close() {
      controller?.abort();
      root = null;
      state = null;
      fileText = '';
    },
    click: onClick,
    change: onChange,
  });
}

function start(profile = null) {
  let read;
  try {
    read = readNetflixHistory(fileText, { profile });
  } catch {
    draw(`<p class="hint bad">That doesn't look like a Netflix viewing-history file. On netflix.com, go to Account → Profiles → your profile → Viewing activity, and choose “Download all”.</p>`);
    return;
  }
  if (read.needsProfile) {
    state.profiles = read.profiles;
    draw(`<p class="lead">This file has several Netflix profiles. Which one is yours?</p>
      <div class="stack">${read.profiles.map((p) => `<button type="button" class="btn wide" data-profile="${esc(p)}">${esc(p)}</button>`).join('')}</div>`);
    return;
  }
  if (!read.items.length) {
    draw('<p class="hint">No shows or movies found in that file.</p>');
    return;
  }
  state.items = read.items;
  state.rows = read.items.map((item) => ({ item, plan: null, checked: false }));
  match();
}

// ---- Matching ---------------------------------------------------------------

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('aborted', 'AbortError')); }, { once: true });
});

const daysSince = (iso) => (iso ? Math.floor((Date.now() - new Date(`${iso}T12:00:00`).getTime()) / 86400000) : null);

async function planFor(item, signal) {
  let kind = item.kind;
  let found = await findByName(item.title, kind === 'show' ? 'show' : 'movie', signal);
  if (kind === 'unknown' && (!found.match || found.score < 3)) {
    // Maybe one episode of a show ("Show: Episode") rather than a movie with a colon in it.
    const show = item.title.split(': ')[0];
    const alt = await findByName(show, 'show', signal);
    if (alt.match && alt.score > (found.match ? found.score : 0)) {
      found = alt;
      kind = 'show';
      item = { ...item, title: show, last: { season: 1, episodeTitle: item.title.split(': ').slice(1).join(': '), bookmark: item.last?.bookmark || 0 }, episodesBySeason: { 1: 1 } };
    }
  }
  if (!found.match || found.score < 2) return null;
  const match = found.match;
  const plan = { match, item, startedAt: item.firstDate || '', finishedAt: '', status: 'completed', progress: { season: 1, episode: 1, time: 0 }, patch: {} };

  if (tracksTime(match)) {
    plan.finishedAt = item.lastDate || '';
    if (item.last?.bookmark > 60) {
      const meta = await loadDetails(match).catch(() => null);
      const minutes = meta?.patch?.runtime || match.duration;
      if (minutes && item.last.bookmark < minutes * 60 * 0.85) {
        plan.status = 'left';
        plan.finishedAt = '';
        plan.progress.time = item.last.bookmark;
      }
    }
    return plan;
  }

  // A show: find the last episode watched, then the one after it.
  const meta = await loadDetails(match).catch(() => null);
  plan.patch = meta?.patch || {};
  const shape = { ...match, ...plan.patch, seasons: plan.patch.seasons || [] };
  let at = null;
  if (item.last?.episodeTitle) at = await episodeByName(match, item.last.episodeTitle, match.kind === 'series' ? item.last.season : null);
  if (!at) {
    const season = item.last?.season || 1;
    at = { season: match.kind === 'series' ? season : 1, episode: Math.max(1, item.episodesBySeason?.[season] || 1) };
  }
  const minutes = shape.duration || 0;
  const bookmark = item.last?.bookmark || 0;
  if (bookmark > 60 && minutes && bookmark < minutes * 60 * 0.9) {
    plan.progress = { ...at, time: bookmark };
    plan.status = 'left';
  } else {
    const next = afterEpisode({ ...shape, progress: { ...at, time: 0 } });
    plan.progress = next.progress;
    plan.status = next.finished ? 'completed' : 'left';
    if (next.finished) {
      plan.progress = { ...at, time: 0 };
      plan.finishedAt = item.lastDate || '';
    }
  }
  if (plan.status === 'left' && daysSince(item.lastDate) != null && daysSince(item.lastDate) <= WATCHING_DAYS) plan.status = 'watching';
  return plan;
}

async function match() {
  controller?.abort();
  const mine = new AbortController();
  controller = mine;
  state.done = false;
  state.stopped = false;
  draw();
  for (let i = 0; i < state.rows.length; i++) {
    if (mine.signal.aborted || !state) return;
    state.at = i;
    const row = state.rows[i];
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        row.plan = await planFor(row.item, mine.signal);
        break;
      } catch (e) {
        if (e.name === 'AbortError') return;
        if (e.status === 429 && attempt < 2) {
          state.waiting = 'Paused for a moment: a database asked us to slow down.';
          drawProgress();
          await sleep(((e.retryAfter || 30) + 1) * 1000, mine.signal).catch(() => {});
          state.waiting = '';
          continue;
        }
        if (navigator.onLine === false) {
          state.waiting = "You're offline. Waiting to reconnect…";
          drawProgress();
          await new Promise((r) => window.addEventListener('online', r, { once: true }));
          state.waiting = '';
          continue;
        }
        row.plan = null;
        break;
      }
    }
    if (!state) return;
    row.looked = true;
    row.have = row.plan ? store.findBySource(row.plan.match.source) : null;
    row.checked = Boolean(row.plan) && !row.have;
    appendRow(i);
    drawProgress();
    await sleep(350, mine.signal).catch(() => {});
  }
  if (mine === controller && state) {
    state.done = true;
    drawProgress();
  }
}

// ---- Drawing ----------------------------------------------------------------

function draw(body = null) {
  if (!root) return;
  root.innerHTML = `<div class="sheet-inner importer">
    <div class="sheet-bar"><h2>Netflix history</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('close')}</button></div>
    ${body ?? `<div data-progress></div>
      <p class="privacy-note">${icon('shield')}<span>Your Netflix file is read on this device and never uploaded. Only each title's name is looked up on TVmaze, AniList or Wikipedia, the same as when you search.</span></p>
      <div class="imp-list" data-list></div>
      <div class="sheet-foot" data-foot></div>`}
  </div>`;
  if (!body) {
    state.rows.forEach((row, i) => { if (row.looked) appendRow(i); });
    drawProgress();
  }
}

function rowSub(row) {
  const { plan, item } = row;
  if (!plan) return 'Not found. Tick to add it by hand anyway.';
  const e = { ...plan.match, ...plan.patch, status: plan.status, progress: plan.progress };
  const bits = [KINDS[plan.match.kind]];
  if (plan.status === 'completed') bits.push(plan.finishedAt ? `Finished ${fmtDate(plan.finishedAt)}` : 'Completed');
  else bits.push(`${STATUS_LABEL[plan.status]} · ${progressLabel(e)}`);
  if (row.have) bits.push('Already in your list: tick to update it');
  return bits.join(' · ');
}

function rowHTML(row, i) {
  const { plan, item } = row;
  const shown = plan ? plan.match : { title: item.title, poster: '' };
  const watched = Object.values(item.episodesBySeason || {}).reduce((a, b) => a + b, 0);
  const netflixLine = [
    normalizeLabel(item.title) !== normalizeLabel(shown.title) ? `On Netflix as “${item.title}”` : '',
    watched > 1 ? `${watched} episodes watched` : '',
    item.lastDate ? `last ${fmtDate(item.lastDate)}` : '',
  ].filter(Boolean).join(' · ');
  return `<label class="imp-row${plan ? '' : ' missing'}">
    <input type="checkbox" data-row="${i}"${row.checked ? ' checked' : ''}>
    ${posterHTML(shown, 'sm')}
    <span class="r-body">
      <span class="r-title">${esc(shown.title)}</span>
      <span class="r-sub">${esc(rowSub(row))}</span>
      ${netflixLine ? `<span class="r-alt">${esc(netflixLine)}</span>` : ''}
    </span>
  </label>`;
}

const normalizeLabel = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

function appendRow(i) {
  const list = root?.querySelector('[data-list]');
  if (!list || list.querySelector(`[data-row="${i}"]`)) return;
  list.insertAdjacentHTML('beforeend', rowHTML(state.rows[i], i));
  showPosters(list);
}

function drawProgress() {
  if (!root || !state) return;
  const box = root.querySelector('[data-progress]');
  const foot = root.querySelector('[data-foot]');
  if (!box || !foot) return;
  const total = state.rows.length;
  const found = state.rows.filter((r) => r.plan).length;
  const looked = state.rows.filter((r) => r.looked).length;
  const shows = state.items.filter((it) => it.kind === 'show').length;
  if (state.done || state.stopped) {
    box.innerHTML = `<p class="lead">Found <b>${found}</b> of ${looked} title${looked === 1 ? '' : 's'}${state.stopped ? ` (stopped before the rest of your ${state.items.length})` : ''}. Untick anything that's wrong, then add the rest.</p>`;
  } else {
    box.innerHTML = `<p class="lead">Your history has <b>${shows}</b> show${shows === 1 ? '' : 's'} and <b>${total - shows}</b> other title${total - shows === 1 ? '' : 's'}. Finding them…</p>
      <span class="scrub" data-pct="${(looked / total).toFixed(4)}"><i></i></span>
      <p class="muted small">${esc(state.waiting || `Looked up ${looked} of ${total}`)}</p>`;
    paintScrubs(box);
  }
  const picked = state.rows.filter((r) => r.checked).length;
  foot.innerHTML = state.done || state.stopped
    ? `<button type="button" class="btn primary wide" data-act="commit"${picked ? '' : ' disabled'}>${icon('plus')} Add ${picked} title${picked === 1 ? '' : 's'}</button>`
    : `<button type="button" class="btn ghost wide" data-act="stop">Stop here and review</button>`;
}

// ---- Actions ----------------------------------------------------------------

function onChange(ev) {
  const box = ev.target.closest('[data-row]');
  if (!box || !state) return;
  state.rows[Number(box.dataset.row)].checked = box.checked;
  drawProgress();
}

function onClick(ev) {
  const t = ev.target;
  const profile = t.closest('[data-profile]');
  if (profile) return start(profile.dataset.profile);
  const act = t.closest('[data-act]')?.dataset.act;
  if (act === 'stop') {
    controller?.abort();
    state.stopped = true;
    state.rows = state.rows.filter((r) => r.looked);
    drawProgress();
  } else if (act === 'commit') {
    commit();
  }
  return undefined;
}

function entryFrom(row) {
  const { plan, item, have } = row;
  if (!plan) {
    const e = newEntry({ kind: item.kind === 'show' ? 'series' : 'movie', title: item.title, source: { name: 'manual' } });
    return { ...e, status: item.kind === 'show' ? 'left' : 'completed', where: 'Netflix', startedAt: item.firstDate || '', finishedAt: item.kind === 'show' ? '' : item.lastDate || '' };
  }
  const base = have || newEntry(plan.match);
  return {
    ...base,
    ...(have ? {} : plan.patch),
    status: plan.status,
    progress: plan.progress,
    where: base.where || 'Netflix',
    startedAt: base.startedAt || plan.startedAt,
    finishedAt: plan.finishedAt || (plan.status === 'completed' ? base.finishedAt : ''),
  };
}

async function commit() {
  const picked = state.rows.filter((r) => r.checked);
  if (!picked.length) return;
  const entries = picked.map(entryFrom);
  await store.saveMany(entries);
  await closeSheet();
  toast(`Added ${entries.length} title${entries.length === 1 ? '' : 's'} from Netflix`);
}
