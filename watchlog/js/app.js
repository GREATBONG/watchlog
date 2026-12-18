// Watchlog: the home screen and start-up.

import { $, $$, debounce, esc, timeAgo, toast, todayISO } from './util.js';
import { store } from './store.js';
import { initSheet } from './sheet.js';
import { hasPendingChanges, initSync, onSyncChange, scheduleSync, syncNow, syncState } from './sync.js';
import { prunePosters, showPosters } from './posters.js';
import { episodeName } from './lookup.js';
import { LOGO, icon } from './icons.js';
import { initLock, whenUnlocked } from './lock.js';
import { isInstalled } from './install.js';
import {
  KINDS, MOODS, MOOD_LABEL, SHORT_STATUS, STATUSES, STATUS_LABEL, afterEpisode, cardSubtitle, factsLine,
  inProgress, normalProgress, paintScrubs, posterHTML, progressLabel, resumeText, runtimeOf, scrubHTML,
  showsProgress, titleHTML, tracksTime, watchedEpisodes,
} from './model.js';
import { openAdd } from './add.js';
import { openDetail } from './detail.js';
import { openSettings } from './settings.js';
import { openFromShare, takeSharedFromAddress } from './share.js';

const VIEW_KEY = 'watchlog:view';
const KIND_TITLE = { all: 'Your shelf', anime: 'Your anime', series: 'Your series', movie: 'Your movies' };
const ui = { kind: 'all', status: 'all', sort: 'updated', q: '' };
try {
  Object.assign(ui, JSON.parse(localStorage.getItem(VIEW_KEY) || '{}'), { q: '' });
} catch { /* ignore */ }
const saveView = () => localStorage.setItem(VIEW_KEY, JSON.stringify({ kind: ui.kind, status: ui.status, sort: ui.sort }));

const SORTS = {
  updated: (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
  added: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
  title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }),
  rating: (a, b) => (b.rating || 0) - (a.rating || 0) || SORTS.updated(a, b),
  year: (a, b) => (b.year || 0) - (a.year || 0) || SORTS.title(a, b),
};

// ---- Pieces -------------------------------------------------------------------

function epNameSlot(e, cls) {
  if (tracksTime(e) || !e.source || e.source.name === 'manual') return '';
  const p = normalProgress(e);
  return `<span class="${cls}" data-epname="${esc(e.id)}" data-at="${p.season}:${p.episode}"></span>`;
}

function cardHTML(e, { shelf = false } = {}) {
  const progress = showsProgress(e.status) && !shelf ? scrubHTML(e, { cls: 'on-poster' }) : '';
  const badge = ui.status === 'all' || shelf ? `<span class="badge s-${e.status}">${SHORT_STATUS[e.status] || ''}</span>` : '';
  const facts = factsLine(e);
  const mood = e.moods?.[0] ? MOOD_LABEL[e.moods[0]] : '';
  return `<button type="button" class="card${shelf ? ' shelf-card' : ''}" data-open="${esc(e.id)}">
    <span class="poster-wrap">
      ${posterHTML(e)}${badge}
      ${facts || mood ? `<span class="hover-meta">${facts ? `<span>${esc(facts)}</span>` : ''}${mood ? `<span class="mood-tag">${esc(mood)}</span>` : ''}</span>` : ''}
      ${progress}
    </span>
    <span class="card-title">${esc(e.title)}</span>
    <span class="card-sub${e.status === 'completed' && e.rating ? ' rated' : ''}">${esc(cardSubtitle(e))}</span>
  </button>`;
}

function heroHTML(e, mode) {
  const kicker = {
    resume: e.status === 'left' ? 'You left off here' : 'Currently watching',
    next: 'Up next on your list',
    finished: 'Recently finished',
  }[mode];
  const meta = [KINDS[e.kind], e.year, e.kind === 'anime' ? e.format : e.network].filter(Boolean).join(' · ');
  let body = '';
  if (mode === 'resume') {
    body = `<p class="hero-where">${esc(resumeText(e))}</p>
      ${epNameSlot(e, 'hero-ep')}
      ${scrubHTML(e, { ticks: true, cls: 'hero-scrub' })}`;
  } else if (mode === 'finished' && e.notes?.trim()) {
    const note = e.notes.trim();
    body = `<blockquote class="hero-quote">${esc(note.length > 180 ? `${note.slice(0, 177)}…` : note)}</blockquote>`;
  } else if (e.rating) {
    body = `<p class="hero-stars" aria-label="${e.rating} stars">${'★'.repeat(e.rating)}<span>${'★'.repeat(5 - e.rating)}</span></p>`;
  }
  const moods = (e.moods || []).map((m) => `<span class="mood-tag">${esc(MOOD_LABEL[m] || m)}</span>`).join('');
  const actions = mode === 'resume' && !tracksTime(e)
    ? `<button type="button" class="btn primary" data-next="${esc(e.id)}">${icon('check')} Finished this episode</button>
       <button type="button" class="btn ghost" data-open="${esc(e.id)}">Details</button>`
    : `<button type="button" class="btn primary" data-open="${esc(e.id)}">${mode === 'resume' ? 'Update where I stopped' : 'Open'}</button>`;
  return `<div class="hero-bg" aria-hidden="true">${e.poster ? `<img alt="" data-poster="${esc(e.poster)}">` : ''}</div>
    <div class="hero-body">
      <button type="button" class="hero-poster-btn" data-open="${esc(e.id)}" aria-label="Open ${esc(e.title)}">${posterHTML(e, 'hero-poster')}</button>
      <div class="hero-text">
        <span class="hero-kicker s-${e.status}"><span class="dot"></span>${kicker}</span>
        <h2 class="hero-name">${titleHTML(e.title)}</h2>
        <p class="hero-meta">${esc(meta)}</p>
        ${body}
        ${moods ? `<div class="tags">${moods}</div>` : ''}
        <div class="hero-actions">${actions}</div>
      </div>
    </div>`;
}

function continueRowHTML(e) {
  return `<div class="cw-row">
    <button type="button" class="cw-open" data-open="${esc(e.id)}">
      ${posterHTML(e, 'thumb')}
      <span class="cw-info">
        <span class="cw-title">${esc(e.title)}</span>
        <span class="cw-where s-${e.status}" title="${esc(STATUS_LABEL[e.status])}"><span class="dot"></span>${esc(progressLabel(e))}</span>
        ${epNameSlot(e, 'cw-ep')}
        ${scrubHTML(e)}
      </span>
    </button>
    ${tracksTime(e) ? '' : `<button type="button" class="round-btn" data-next="${esc(e.id)}" title="I finished this episode" aria-label="I finished this episode of ${esc(e.title)}">${icon('check')}</button>`}
  </div>`;
}

function statsHTML(list) {
  const year = new Date().getFullYear();
  const count = (s) => list.filter((e) => e.status === s).length;
  const thisYear = list.filter((e) => e.status === 'completed' && String(e.finishedAt || '').startsWith(String(year))).length;
  const tiles = [
    { cls: 's-watching', n: count('watching'), label: 'Watching now', filter: 'watching' },
    { cls: 's-left', n: count('left'), label: 'Left midway', filter: 'left' },
    { cls: 's-completed', n: count('completed'), label: thisYear ? `Completed · ${thisYear} in ${year}` : 'Completed', filter: 'completed' },
    { cls: 's-planned', n: list.reduce((sum, e) => sum + watchedEpisodes(e), 0), label: 'Episodes watched' },
  ];
  return tiles.map((t) => (t.filter
    ? `<button type="button" class="stat ${t.cls}" data-filter="${t.filter}" data-scroll><span class="stat-n">${t.n}</span><span class="stat-label">${t.label}</span></button>`
    : `<div class="stat ${t.cls}"><span class="stat-n">${t.n}</span><span class="stat-label">${t.label}</span></div>`)).join('');
}

function shelvesHTML(list) {
  const shelves = [];
  const planned = list.filter((e) => e.status === 'planned').sort(SORTS.added);
  if (planned.length) shelves.push({ title: 'Up next', note: 'Waiting on your list', items: planned });
  const short = list.filter((e) => tracksTime(e) && runtimeOf(e) && runtimeOf(e) <= 90 && (e.status === 'planned' || e.status === 'left'));
  if (short.length) shelves.push({ title: 'Under 90 minutes', note: 'For a short night in', items: short });
  for (const m of MOODS) {
    const items = list.filter((e) => e.moods?.includes(m.id) && e.status !== 'dropped').sort(SORTS.updated);
    if (items.length) shelves.push({ title: m.label, note: m.note, items });
  }
  const favourites = list.filter((e) => (e.rating || 0) >= 4).sort(SORTS.rating);
  if (favourites.length) shelves.push({ title: 'Your favourites', note: 'Rated four stars and up', items: favourites });
  return shelves.map((s) => `<section class="shelf">
      <div class="shelf-head"><h2 class="section-title">${esc(s.title)}</h2><span class="shelf-note">${esc(s.note)}</span></div>
      <div class="rail">${s.items.slice(0, 24).map((e) => cardHTML(e, { shelf: true })).join('')}</div>
    </section>`).join('');
}

const welcomeHTML = () => `<div class="welcome">
  ${LOGO}
  <h1 class="welcome-title">Your quiet corner<em> for everything you watch</em></h1>
  <p>Keep a cozy log of the anime, series and movies you've watched. Note where you left off, and pick it back up whenever you like.</p>
  <div class="actions center">
    <button type="button" class="btn primary" data-act="add">${icon('plus')} Add your first title</button>
    <button type="button" class="btn ghost" data-act="link">${icon('link')} I already use Watchlog on another device</button>
  </div>
</div>`;

// ---- Render -------------------------------------------------------------------

function render() {
  const all = store.list();
  const empty = all.length === 0;
  document.body.classList.toggle('is-empty', empty);
  $('#welcome').hidden = !empty;
  $('#home').hidden = empty;
  if (empty) {
    if (!$('#welcome').innerHTML) $('#welcome').innerHTML = welcomeHTML();
    return;
  }
  $('#welcome').innerHTML = '';

  const ofKind = ui.kind === 'all' ? all : all.filter((e) => e.kind === ui.kind);
  const q = ui.q.trim().toLowerCase();
  const searching = q.length > 0;
  document.body.classList.toggle('searching', searching);
  for (const b of $$('#kindSeg [data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === ui.kind));

  // Hero: what you're in the middle of; otherwise what's next, or what you just finished.
  const going = ofKind.filter(inProgress).sort(SORTS.updated);
  let heroEntry = going[0];
  let mode = 'resume';
  if (!heroEntry) {
    heroEntry = ofKind.filter((e) => e.status === 'planned').sort(SORTS.added)[0];
    mode = 'next';
  }
  if (!heroEntry) {
    heroEntry = ofKind.filter((e) => e.status === 'completed').sort(SORTS.updated)[0];
    mode = 'finished';
  }
  const hero = $('#hero');
  hero.hidden = !heroEntry || searching;
  hero.innerHTML = heroEntry ? heroHTML(heroEntry, mode) : '';

  const rest = mode === 'resume' ? going.slice(1, 25) : [];
  $('#continuePanel').hidden = rest.length === 0;
  $('#continueList').innerHTML = rest.map(continueRowHTML).join('');
  $('#stats').innerHTML = statsHTML(ofKind);
  $('#shelves').innerHTML = searching ? '' : shelvesHTML(ofKind);

  const matching = searching ? ofKind.filter((e) => `${e.title} ${e.altTitle || ''}`.toLowerCase().includes(q)) : ofKind;
  const counts = { all: matching.length };
  for (const e of matching) counts[e.status] = (counts[e.status] || 0) + 1;
  $('#statusChips').innerHTML = [{ id: 'all' }, ...STATUSES].map((s) =>
    `<button type="button" class="chip${s.id === 'all' ? '' : ` s-${s.id}`}" data-filter="${s.id}" aria-pressed="${ui.status === s.id}">${
      s.id === 'all' ? 'All' : `<span class="dot"></span>${SHORT_STATUS[s.id]}`}<span class="count">${counts[s.id] || 0}</span></button>`).join('');

  const shown = (ui.status === 'all' ? matching : matching.filter((e) => e.status === ui.status)).sort(SORTS[ui.sort] || SORTS.updated);
  $('#libTitle').textContent = searching ? `Results for “${ui.q.trim()}”` : ui.status === 'all' ? KIND_TITLE[ui.kind] : STATUS_LABEL[ui.status];
  $('#libCount').textContent = shown.length ? String(shown.length) : '';
  $('#sort').value = ui.sort;
  $('#grid').innerHTML = shown.map((e) => cardHTML(e)).join('');
  const none = $('#empty');
  none.hidden = shown.length > 0;
  if (!shown.length) none.innerHTML = `<p class="big">Nothing here yet</p><p>${searching ? 'No titles on your shelf match that search.' : 'No titles with this status.'}</p>`;

  const root = $('.app');
  paintScrubs(root);
  showPosters(root);
  fillEpisodeNames(heroEntry && mode === 'resume' ? [heroEntry, ...rest] : rest);
}

let nameChain = Promise.resolve();
function fillEpisodeNames(list) {
  for (const e of list) {
    if (tracksTime(e) || !e.source || e.source.name === 'manual') continue;
    const { season, episode } = normalProgress(e);
    const at = `${season}:${episode}`;
    nameChain = nameChain
      .then(() => episodeName(e, season, episode))
      .then((name) => {
        if (!name) return;
        for (const el of document.querySelectorAll(`[data-epname="${CSS.escape(e.id)}"]`)) {
          if (el.dataset.at === at) el.textContent = `“${name}”`;
        }
      })
      .catch(() => {});
  }
}

function renderSyncButton(s = syncState()) {
  const btn = $('#syncBtn');
  const [ic, short, label] = {
    off: ['cloudOff', 'Sync off', 'Sync is off. Tap to set it up.'],
    idle: ['cloud', 'Sync on', 'Sync is on'],
    syncing: ['sync', 'Syncing', 'Syncing…'],
    ok: ['cloudCheck', 'Synced', `Synced ${timeAgo(s.lastSync)}`],
    offline: ['cloudOff', 'Offline', "You're offline. Changes will sync when you're back online."],
    error: ['cloudAlert', 'Sync issue', `Sync problem: ${s.error}`],
    locked: ['lock', 'Locked', 'Sync is locked. Tap to type your passphrase.'],
  }[s.status] || ['cloud', 'Sync', 'Sync'];
  btn.dataset.state = s.status;
  btn.innerHTML = `${icon(ic, s.status === 'syncing' ? 'spin' : '')}<span>${short}</span>`;
  btn.title = label;
  btn.setAttribute('aria-label', label);
}

// ---- Actions ------------------------------------------------------------------

async function quickNext(id) {
  const e = store.get(id);
  if (!e) return;
  const before = structuredClone(e);
  const { progress, finished } = afterEpisode(e);
  const updated = { ...e, progress, status: finished ? 'completed' : 'watching' };
  if (finished && !updated.finishedAt) updated.finishedAt = todayISO();
  await store.save(updated);
  toast(finished ? `Finished “${e.title}”. Marked as completed.` : `${e.title}: now on ${progressLabel(updated)}`, {
    actionLabel: 'Undo',
    onAction: () => store.save(before),
  });
}

async function onSyncButton() {
  const s = syncState();
  if (!s.configured || s.status === 'error' || s.status === 'locked') {
    openSettings();
    return;
  }
  await syncNow();
  const after = syncState();
  toast(after.status === 'ok' ? 'Your list is up to date' : after.status === 'offline' ? "You're offline" : after.error || 'Sync finished');
}

function onClick(ev) {
  const t = ev.target;
  if (t.closest('#sheet')) return;
  const next = t.closest('[data-next]');
  if (next) return quickNext(next.dataset.next);
  const open = t.closest('[data-open]');
  if (open) return openDetail(open.dataset.open);
  const filter = t.closest('[data-filter]');
  if (filter) {
    ui.status = filter.dataset.filter;
    saveView();
    render();
    if (filter.hasAttribute('data-scroll')) $('#library').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return undefined;
  }
  const kind = t.closest('#kindSeg [data-kind]');
  if (kind) {
    ui.kind = kind.dataset.kind;
    saveView();
    return render();
  }
  const act = t.closest('[data-act]')?.dataset.act;
  if (act === 'add') openAdd(ui.kind);
  else if (act === 'link') openSettings('code');
  else if (act === 'settings') openSettings();
  else if (act === 'sync') onSyncButton();
  return undefined;
}

// ---- Start-up -----------------------------------------------------------------

// Ask the browser not to clear Watchlog's data when space runs low (granted silently once installed).
let askedToKeep = false;
function keepStorage() {
  if (askedToKeep || !store.list().length) return;
  askedToKeep = true;
  navigator.storage?.persist?.().catch(() => {});
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (location.protocol !== 'https:' && !local) return;
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Installed (opened from its icon), Watchlog behaves like an app: no pinch-zoom
// and no browser menus on long-press. In a browser tab it stays a normal page.
const VIEWPORT = 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content';
function appMode() {
  const apply = () => {
    const installed = isInstalled();
    document.documentElement.classList.toggle('standalone', installed);
    const meta = document.querySelector('meta[name="viewport"]');
    if (meta) meta.content = installed ? `${VIEWPORT}, maximum-scale=1, user-scalable=no` : VIEWPORT;
  };
  apply();
  matchMedia('(display-mode: standalone)').addEventListener?.('change', apply);
  // Stay upright on phones right away (the manifest does the same once Chrome
  // refreshes the installed app). Tablets and PCs can still turn.
  if (isInstalled() && Math.min(screen.width, screen.height) < 600) {
    screen.orientation?.lock?.('portrait').catch(() => {});
  }
  document.addEventListener('contextmenu', (e) => {
    if (!document.documentElement.classList.contains('standalone') || !matchMedia('(pointer: coarse)').matches) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable], a[href], .synopsis')) return;
    e.preventDefault();
  });
}

async function start() {
  appMode();
  initLock(); // before anything of the list is drawn
  const shared = takeSharedFromAddress();
  $('#brandLogo').innerHTML = LOGO;
  $('#settingsBtn').innerHTML = icon('settings');
  $('#searchIcon').innerHTML = icon('search');
  $('#addBtn').innerHTML = `${icon('plus')}<span>Add</span>`;
  renderSyncButton();

  initSheet();
  await store.load();
  render();

  store.subscribe(({ local }) => {
    render();
    keepStorage();
    if (local) scheduleSync();
  });
  keepStorage();
  onSyncChange(renderSyncButton);

  document.addEventListener('click', onClick);
  $('#q').addEventListener('input', debounce((e) => {
    ui.q = e.target.value;
    render();
  }, 120));
  $('#sort').addEventListener('change', (e) => {
    ui.sort = e.target.value;
    saveView();
    render();
  });
  window.addEventListener('scroll', () => {
    $('#topbar').classList.toggle('scrolled', window.scrollY > 4);
  }, { passive: true });

  await initSync({ getAll: () => store.all(), applyRemote: (list) => store.applyRemote(list) });

  // Pull changes from other devices when coming back to the app; push before leaving.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (hasPendingChanges()) syncNow();
    } else if (Date.now() - syncState().lastSync > 60_000) {
      syncNow();
    }
  });
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => renderSyncButton());
  setInterval(() => {
    if (document.visibilityState === 'visible') syncNow();
    renderSyncButton();
  }, 5 * 60_000);

  registerServiceWorker();
  if (shared) whenUnlocked().then(() => openFromShare(shared));
  prunePosters(store.list().map((e) => e.poster).filter(Boolean)).catch(() => {});
}

start().catch((err) => {
  console.error(err);
  document.body.innerHTML = `<div class="fatal"><p class="big">Watchlog could not start</p><p>${esc(err?.message || err)}</p><p>Private or incognito windows sometimes block storage. Try a normal window.</p></div>`;
});
