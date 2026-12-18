// The "Add a title" sheet: search a database, pick a result, or add by hand.

import { openSheet } from './sheet.js';
import { openDetail } from './detail.js';
import { SOURCE_NAMES, search } from './lookup.js';
import { store } from './store.js';
import { icon } from './icons.js';
import { debounce, esc, toast, uid } from './util.js';
import { hasLink } from './links.js';
import { showPosters } from './posters.js';
import { KINDS, posterHTML, tracksTime } from './model.js';

const PLACEHOLDER = {
  anime: 'Search anime, e.g. Frieren',
  series: 'Search series, e.g. Dark',
  movie: 'Search movies, e.g. Interstellar',
};

let kind = 'anime';
let results = [];
let controller = null;
let root = null;
const runSoon = debounce(run, 450);

/** Open the Add sheet; `query` fills in the search (and runs it), `note` explains why. */
export function openAdd(preferredKind, { query = '', note = '' } = {}) {
  if (KINDS[preferredKind]) kind = preferredKind;
  results = [];
  openSheet({
    render(d) {
      root = d;
      d.innerHTML = layout(note);
      if (query) {
        root.querySelector('[data-q]').value = query;
        run();
      }
    },
    opened() {
      if (!query) root.querySelector('[data-q]')?.focus();
    },
    close() {
      controller?.abort();
      runSoon.cancel();
      root = null;
    },
    click: onClick,
    input: onInput,
    keydown: onKey,
  });
}

const hint = () => `<p class="hint">Type a name to search ${SOURCE_NAMES[kind]}, or paste a link from a streaming app.</p>`;
const privacyNote = () => `${icon('shield')}<span>Only the words you type are sent to ${SOURCE_NAMES[kind]} to find the poster and episodes. For a link, only the title's ID goes to Wikidata. Your list is never sent.</span>`;

function layout(note = '') {
  return `<div class="sheet-inner add">
    <div class="sheet-bar">
      <h2>Add a title</h2>
      <button type="button" class="icon-btn" data-close aria-label="Close">${icon('close')}</button>
    </div>
    <div class="seg seg-full" role="tablist" aria-label="Type of title">
      ${Object.entries({ anime: 'Anime', series: 'Series', movie: 'Movie' }).map(([k, label]) =>
    `<button type="button" role="tab" data-kind="${k}" aria-selected="${k === kind}">${label}</button>`).join('')}
    </div>
    <div class="search-row">
      <label class="search big">${icon('search')}<input type="search" data-q enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${PLACEHOLDER[kind]}" aria-label="Search by name or paste a link"></label>
      ${navigator.clipboard?.readText ? `<button type="button" class="btn paste-btn" data-act="paste" title="Paste a link from a streaming app">${icon('link')}<span>Paste link</span></button>` : ''}
    </div>
    ${note ? `<p class="add-note">${esc(note)}</p>` : ''}
    <div class="results" data-results aria-live="polite">${hint()}</div>
    <button type="button" class="btn ghost wide" data-act="manual">${icon('plus')} Can't find it? Add it by hand</button>
    <p class="privacy-note" data-privacy>${privacyNote()}</p>
  </div>`;
}

function resultHTML(r, i) {
  const have = store.findBySource(r.source);
  return `<button type="button" class="result" data-pick="${i}">
    ${posterHTML(r, 'sm')}
    <span class="r-body">
      <span class="r-title">${esc(r.title)}</span>
      ${r.altTitle ? `<span class="r-alt">${esc(r.altTitle)}</span>` : ''}
      ${r.subtitle ? `<span class="r-sub">${esc(r.subtitle)}</span>` : ''}
      ${have ? '<span class="in-list">In your list</span>' : ''}
    </span>
  </button>`;
}

async function fromLink(text) {
  const box = root.querySelector('[data-results]');
  controller?.abort();
  controller = null;
  box.innerHTML = '<div class="spinner" role="progressbar" aria-label="Reading the link"></div><p class="hint">Reading the link…</p>';
  const { openFromShare } = await import('./share.js');
  const opened = await openFromShare({ text }, { fromAdd: true });
  if (!opened && root) box.innerHTML = '<p class="hint bad">Couldn\'t find a title in that link. Type the name instead.</p>';
}

async function run() {
  if (!root) return;
  const q = root.querySelector('[data-q]').value.trim();
  const box = root.querySelector('[data-results]');
  if (hasLink(q)) {
    runSoon.cancel();
    fromLink(q);
    return;
  }
  controller?.abort();
  if (q.length < 2) {
    results = [];
    box.innerHTML = hint();
    return;
  }
  const mine = new AbortController();
  controller = mine;
  box.innerHTML = '<div class="spinner" role="progressbar" aria-label="Searching"></div>';
  try {
    const found = await search(kind, q, mine.signal);
    if (mine !== controller || !root) return;
    results = found;
    box.innerHTML = found.length
      ? found.map(resultHTML).join('')
      : `<p class="hint">Nothing found on ${SOURCE_NAMES[kind]}. Check the spelling, or add it by hand.</p>`;
    showPosters(box);
  } catch (e) {
    if (e.name === 'AbortError' || mine !== controller || !root) return;
    box.innerHTML = `<p class="hint bad">${navigator.onLine === false
      ? "You're offline. Connect to search, or add it by hand."
      : `Couldn't search ${SOURCE_NAMES[kind]}. ${esc(e.message)}`}</p>`;
  }
}

export function newEntry(r) {
  return {
    id: uid(),
    kind: r.kind,
    title: r.title || '',
    altTitle: r.altTitle || '',
    year: r.year || null,
    poster: r.poster || '',
    source: r.source,
    format: r.format || '',
    network: r.network || '',
    genres: r.genres || [],
    ongoing: Boolean(r.ongoing),
    totalEpisodes: r.totalEpisodes || null,
    seasons: [],
    duration: r.duration || null,
    runtime: r.runtime || null,
    status: tracksTime(r) ? 'completed' : 'watching',
    progress: { season: 1, episode: 1, time: 0 },
    rating: 0,
    moods: [],
    notes: '',
    where: '',
    startedAt: '',
    finishedAt: '',
  };
}

function setKind(k) {
  if (k === kind) return;
  kind = k;
  for (const b of root.querySelectorAll('[data-kind]')) b.setAttribute('aria-selected', String(b.dataset.kind === k));
  const input = root.querySelector('[data-q]');
  input.placeholder = PLACEHOLDER[k];
  root.querySelector('[data-privacy]').innerHTML = privacyNote();
  runSoon.cancel();
  run();
  input.focus();
}

function onClick(ev) {
  const t = ev.target;
  const k = t.closest('[data-kind]');
  if (k) return setKind(k.dataset.kind);
  const pick = t.closest('[data-pick]');
  if (pick) {
    const r = results[Number(pick.dataset.pick)];
    if (!r) return undefined;
    const have = store.findBySource(r.source);
    return have ? openDetail(have.id) : openDetail(newEntry(r), { isNew: true });
  }
  if (t.closest('[data-act="paste"]')) return pasteLink();
  if (t.closest('[data-act="manual"]')) {
    const title = root.querySelector('[data-q]').value.trim();
    return openDetail(newEntry({ kind, title, source: { name: 'manual' } }), { isNew: true, editInfo: true });
  }
  return undefined;
}

async function pasteLink() {
  const input = root.querySelector('[data-q]');
  let text = '';
  try {
    text = (await navigator.clipboard.readText()).trim();
  } catch { /* not allowed: fall through */ }
  if (!root) return;
  if (!text) {
    input.focus();
    toast('Paste the link into the search box');
    return;
  }
  input.value = text;
  run();
}

function onInput(ev) {
  if (!ev.target.matches('[data-q]')) return;
  if (ev.inputType === 'insertFromPaste' || hasLink(ev.target.value)) {
    runSoon.cancel();
    run();
  } else {
    runSoon();
  }
}

function onKey(ev) {
  if (ev.key === 'Enter' && ev.target.matches('[data-q]')) {
    ev.preventDefault();
    runSoon.cancel();
    run();
  }
}
