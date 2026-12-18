// The sheet for one title: status, where you stopped, rating, thoughts.
// Existing titles save as you go. New titles save when you press "Add".

import { store } from './store.js';
import { openSheet, closeSheet } from './sheet.js';
import { icon } from './icons.js';
import { debounce, esc, fmtRuntime, splitTime, toast, todayISO } from './util.js';
import { stableStringify } from './merge.js';
import {
  KINDS, MOODS, STATUSES, WHERE, afterEpisode, normalProgress, paintScrubs, posterHTML, progressRatio,
  runtimeOf, scrubHTML, seasonEpisodes, showsProgress, titleHTML, totalEpisodes, tracksTime,
} from './model.js';
import { episodeName, loadDetails, metaKey, sourceLink } from './lookup.js';
import { showPosters } from './posters.js';

let draft = null;
let isNew = false;
let root = null;
let dirty = false;
let epToken = 0;

const saveSoon = debounce(saveNow, 450);
const fillEpisodeNameSoon = debounce(fillEpisodeName, 300);

async function saveNow() {
  saveSoon.cancel();
  if (!draft || isNew || !dirty) return;
  dirty = false;
  const saved = await store.save(draft);
  if (draft?.id === saved.id) draft.updatedAt = saved.updatedAt;
}

function persist() {
  if (isNew) return;
  dirty = true;
  saveSoon();
}

export function openDetail(entryOrId, { isNew: fresh = false, editInfo = false } = {}) {
  const base = typeof entryOrId === 'string' ? store.get(entryOrId) : entryOrId;
  if (!base) return;
  draft = structuredClone(base);
  draft.progress = normalProgress(draft);
  isNew = fresh;
  dirty = false;
  openSheet({
    render(d) {
      root = d;
      draw({ editInfo });
    },
    opened() {
      if (editInfo) root.querySelector('[data-info="title"]')?.focus();
    },
    close() {
      saveNow();
      root = null;
      draft = null;
    },
    click: onClick,
    input: onInput,
    change: onChange,
  });
}

function draw({ editInfo = false } = {}) {
  const scroll = root.scrollTop;
  root.innerHTML = layout(editInfo);
  showPosters(root);
  renderProgress();
  fillAbout();
  root.scrollTop = scroll;
}

// ---- Markup ---------------------------------------------------------------

function facts(e) {
  const bits = [e.year];
  if (tracksTime(e)) {
    if (runtimeOf(e)) bits.push(fmtRuntime(runtimeOf(e)));
  } else if (e.kind === 'series') {
    if (e.seasons?.length) bits.push(`${e.seasons.length} season${e.seasons.length > 1 ? 's' : ''}`, `${totalEpisodes(e)} episodes`);
  } else if (e.totalEpisodes) {
    bits.push(`${e.totalEpisodes} episode${e.totalEpisodes > 1 ? 's' : ''}`);
  }
  if (e.ongoing) bits.push(e.kind === 'anime' ? 'Still airing' : 'Still running');
  return bits.filter(Boolean).join(' · ');
}

const starsHTML = (rating) => [1, 2, 3, 4, 5].map((n) =>
  `<button type="button" class="star${n <= rating ? ' on' : ''}" data-star="${n}" role="radio" aria-checked="${n === rating}" aria-label="${n} star${n > 1 ? 's' : ''}">${icon('star')}</button>`,
).join('');

function editHTML(e) {
  let count;
  if (e.kind === 'series') {
    count = `<label class="fld fld-wide"><span>Episodes in each season</span><input data-info="seasons" inputmode="numeric" autocomplete="off" placeholder="For example: 10, 8, 8" value="${esc((e.seasons || []).map((s) => s.eps).join(', '))}"></label>`;
  } else if (tracksTime(e)) {
    count = `<label class="fld"><span>Runtime (minutes)</span><input type="number" min="1" inputmode="numeric" data-info="runtime" value="${esc(runtimeOf(e) || '')}"></label>`;
  } else {
    count = `<label class="fld"><span>Total episodes</span><input type="number" min="1" inputmode="numeric" data-info="totalEpisodes" value="${esc(e.totalEpisodes || '')}"></label>`;
  }
  const canRefresh = metaKey(e) && e.kind !== 'movie';
  return `<div class="fields">
      <label class="fld fld-wide"><span>Title</span><input data-info="title" autocomplete="off" value="${esc(e.title || '')}" placeholder="Title"></label>
      <label class="fld"><span>Year</span><input type="number" inputmode="numeric" min="1880" max="2100" data-info="year" value="${esc(e.year || '')}"></label>
      ${count}
    </div>
    ${canRefresh ? `<button type="button" class="btn ghost small" data-act="refresh">${icon('sync')} Refresh episode info</button>` : ''}`;
}

function layout(editInfo) {
  const e = draft;
  const kicker = [KINDS[e.kind], e.kind === 'anime' ? e.format : e.network].filter(Boolean).join(' · ');
  const link = sourceLink(e);
  return `<div class="sheet-inner detail">
    <div class="sheet-bar">
      <span class="sheet-tag">${isNew ? 'New title' : ''}</span>
      <button type="button" class="icon-btn" data-close aria-label="Close">${icon('close')}</button>
    </div>

    <div class="d-hero">
      <div class="hero-bg" aria-hidden="true">${e.poster ? `<img alt="" data-poster="${esc(e.poster)}">` : ''}</div>
      ${posterHTML(e, 'lg')}
      <div class="hero-info">
        <div class="kicker">${esc(kicker)}</div>
        <h2 class="hero-title" data-hero-title>${titleHTML(e.title)}</h2>
        ${e.altTitle ? `<div class="hero-alt">${esc(e.altTitle)}</div>` : ''}
        <div class="hero-facts" data-facts>${esc(facts(e))}</div>
        ${e.genres?.length ? `<div class="tags">${e.genres.map((g) => `<span class="tag">${esc(g)}</span>`).join('')}</div>` : ''}
      </div>
    </div>

    <section class="block">
      <h3 class="block-label">Status</h3>
      <div class="status-pick" role="radiogroup" aria-label="Status">
        ${STATUSES.map((s) => `<button type="button" role="radio" class="status-opt s-${s.id}" data-status="${s.id}" aria-checked="${e.status === s.id}">${s.label}</button>`).join('')}
      </div>
    </section>

    <section class="block" data-progress></section>

    <section class="block">
      <h3 class="block-label">My rating</h3>
      <div class="stars" data-stars role="radiogroup" aria-label="My rating">${starsHTML(e.rating || 0)}</div>
    </section>

    <section class="block">
      <h3 class="block-label">Mood</h3>
      <div class="mood-pick" role="group" aria-label="Mood">
        ${MOODS.map((m) => `<button type="button" class="mood-opt" data-mood="${m.id}" aria-pressed="${Boolean(e.moods?.includes(m.id))}">${esc(m.label)}</button>`).join('')}
      </div>
    </section>

    <section class="block">
      <label class="block-label" for="d-notes">My thoughts</label>
      <textarea id="d-notes" data-field="notes" rows="4" placeholder="What did you think? Favourite moments, who recommended it…">${esc(e.notes || '')}</textarea>
    </section>

    <section class="block fields">
      <label class="fld fld-wide"><span>Where I watch it</span><input data-field="where" list="where-list" autocomplete="off" value="${esc(e.where || '')}" placeholder="Netflix, Crunchyroll…"></label>
      <label class="fld"><span>Started</span><input type="date" data-field="startedAt" value="${esc(e.startedAt || '')}"></label>
      <label class="fld"><span>Finished</span><input type="date" data-field="finishedAt" value="${esc(e.finishedAt || '')}"></label>
      <datalist id="where-list">${WHERE.map((w) => `<option value="${esc(w)}"></option>`).join('')}</datalist>
    </section>

    <details class="block fold" data-about${isNew && !editInfo ? ' open' : ''}>
      <summary>About</summary>
      <p class="synopsis" data-synopsis>${metaKey(e) ? '<span class="muted">Loading…</span>' : '<span class="muted">Added by hand.</span>'}</p>
      ${link ? `<a class="ext" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">${icon('external')} Open on ${esc(link.label)}</a>` : ''}
    </details>

    <details class="block fold" data-edit${editInfo ? ' open' : ''}>
      <summary>Edit details</summary>
      <div data-edit-body>${editHTML(e)}</div>
    </details>

    ${isNew
    ? `<div class="sheet-foot"><button type="button" class="btn primary wide" data-act="add">${icon('plus')} Add to my list</button></div>`
    : `<button type="button" class="btn ghost danger remove-btn" data-act="remove">${icon('trash')} Remove from my list</button>`}
  </div>`;
}

function timeHTML(total) {
  const { h, m, s } = splitTime(total);
  const two = (n) => String(n).padStart(2, '0');
  return `<span class="time-in" role="group" aria-label="Time in the episode">
    <input type="number" inputmode="numeric" min="0" max="99" data-t="h" value="${total ? h : ''}" placeholder="0" aria-label="Hours">
    <b>:</b><input type="number" inputmode="numeric" min="0" max="59" data-t="m" value="${total ? two(m) : ''}" placeholder="00" aria-label="Minutes">
    <b>:</b><input type="number" inputmode="numeric" min="0" max="59" data-t="s" value="${total ? two(s) : ''}" placeholder="00" aria-label="Seconds">
  </span>`;
}

function seasonHTML(e, season) {
  if (e.seasons?.length) {
    const opts = e.seasons.map((s) => `<option value="${s.n}"${s.n === season ? ' selected' : ''}>Season ${s.n}</option>`);
    if (!e.seasons.some((s) => s.n === season)) opts.push(`<option value="${season}" selected>Season ${season}</option>`);
    return `<label class="ctl"><span class="row-label">Season</span><select data-season>${opts.join('')}</select></label>`;
  }
  return `<label class="ctl"><span class="row-label">Season</span><input type="number" min="1" inputmode="numeric" class="num" data-season value="${season}"></label>`;
}

function renderProgress() {
  const box = root?.querySelector('[data-progress]');
  if (!box) return;
  const e = draft;
  if (!showsProgress(e.status)) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  const p = e.progress;
  const label = e.status === 'dropped' ? 'Where I stopped' : 'Where I left off';
  if (tracksTime(e)) {
    const rt = runtimeOf(e);
    box.innerHTML = `<h3 class="block-label">${label}</h3>
      <div class="panel">
        <div class="row"><span class="row-label">Stopped at</span>${timeHTML(p.time)}${rt ? `<span class="of">of ${fmtRuntime(rt)}</span>` : ''}</div>
        ${scrubHTML(e)}
      </div>`;
    paintScrubs(box);
    return;
  }
  const inSeason = e.kind === 'series' ? seasonEpisodes(e, p.season) : e.totalEpisodes;
  box.innerHTML = `<h3 class="block-label">${label}</h3>
    <div class="panel">
      <div class="row">
        ${e.kind === 'series' ? seasonHTML(e, p.season) : ''}
        <div class="ctl"><span class="row-label">Episode</span>
          <div class="ep-wrap">
            <div class="stepper">
              <button type="button" data-step="-1" aria-label="Previous episode">${icon('minus')}</button>
              <input type="number" min="1" inputmode="numeric" data-ep value="${p.episode}" aria-label="Episode number">
              <button type="button" data-step="1" aria-label="Next episode">${icon('plus')}</button>
            </div>
            ${inSeason ? `<span class="of">of ${inSeason}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="ep-name" data-epname></div>
      <div class="row"><span class="row-label">Stopped at</span>${timeHTML(p.time)}<span class="hint-inline">optional</span></div>
      ${scrubHTML(e, { ticks: true })}
      <button type="button" class="btn primary" data-act="next">${icon('check')} I finished this episode</button>
    </div>`;
  paintScrubs(box);
  fillEpisodeName();
}

// ---- Background info ------------------------------------------------------

async function fillEpisodeName() {
  const token = ++epToken;
  const el = root?.querySelector('[data-epname]');
  if (!el || !draft) return;
  el.textContent = '';
  const { season, episode } = draft.progress;
  const name = await episodeName(draft, season, episode);
  if (token !== epToken || !root) return;
  const node = root.querySelector('[data-epname]');
  if (node) node.textContent = name ? `“${name}”` : '';
}

async function fillAbout() {
  const e = draft;
  if (!metaKey(e)) return;
  const meta = await loadDetails(e, { maxAgeDays: e.ongoing ? 2 : null });
  if (!root || draft?.id !== e.id) return;
  const p = root.querySelector('[data-synopsis]');
  if (p) {
    p.textContent = meta?.synopsis
      || (meta ? 'No synopsis available.' : 'Could not load the synopsis. Check your internet connection.');
  }
  if (meta?.patch && (meta.fetchedAt || 0) > (draft.detailsAt || 0)) applyPatch(meta.patch, meta.fetchedAt);
}

/** Update episode counts and the like from fresh database info. */
function applyPatch(patch, fetchedAt) {
  const changed = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || (Array.isArray(v) && !v.length)) continue;
    if (stableStringify(draft[k] ?? null) !== stableStringify(v)) changed[k] = v;
  }
  draft.detailsAt = fetchedAt;
  if (!Object.keys(changed).length) return;
  Object.assign(draft, changed);
  root.querySelector('[data-facts]').textContent = facts(draft);
  const editBody = root.querySelector('[data-edit-body]');
  if (editBody && !editBody.contains(document.activeElement)) editBody.innerHTML = editHTML(draft);
  renderProgress();
  persist();
}

async function refreshInfo() {
  toast('Checking for new episodes…', { ms: 1500 });
  const meta = await loadDetails(draft, { force: true });
  if (!root || !meta) {
    toast('Could not reach the database. Check your internet connection.');
    return;
  }
  draft.detailsAt = 0;
  applyPatch(meta.patch || {}, meta.fetchedAt);
  persist();
  toast('Episode info is up to date');
}

// ---- Actions --------------------------------------------------------------

function setField(name, value) {
  draft[name] = value;
  const el = root.querySelector(`[data-field="${name}"]`);
  if (el) el.value = value;
}

function setStatus(id) {
  if (draft.status === id) return;
  draft.status = id;
  if (!isNew) {
    if ((id === 'watching' || id === 'left') && !draft.startedAt) setField('startedAt', todayISO());
    if (id === 'completed' && !draft.finishedAt) setField('finishedAt', todayISO());
  }
  for (const b of root.querySelectorAll('[data-status]')) b.setAttribute('aria-checked', String(b.dataset.status === id));
  renderProgress();
  persist();
}

function updateBar() {
  const bar = root?.querySelector('[data-progress] .scrub');
  if (!bar) return;
  const pct = progressRatio(draft);
  bar.style.setProperty('--pct', pct.toFixed(4));
  bar.setAttribute('aria-valuenow', String(Math.round(pct * 100)));
}

function clearTimeInputs() {
  for (const el of root.querySelectorAll('[data-progress] [data-t]')) el.value = '';
}

function stepEpisode(delta) {
  const p = draft.progress;
  const max = draft.kind === 'series' ? seasonEpisodes(draft, p.season) : draft.totalEpisodes;
  let ep = p.episode + delta;
  if (ep < 1) ep = 1;
  if (max && ep > max) ep = max;
  if (ep === p.episode) return;
  draft.progress = { ...p, episode: ep, time: 0 };
  root.querySelector('[data-ep]').value = ep;
  clearTimeInputs();
  updateBar();
  fillEpisodeNameSoon();
  persist();
}

function finishEpisode() {
  const before = structuredClone(draft);
  const { progress, finished } = afterEpisode(draft);
  draft.progress = progress;
  if (draft.status === 'left') draft.status = 'watching';
  if (finished) {
    draft.status = 'completed';
    if (!draft.finishedAt) draft.finishedAt = todayISO();
    draw();
    persist();
    if (!isNew) {
      toast(`Finished “${draft.title}”. Marked as completed.`, { actionLabel: 'Undo', onAction: () => undo(before) });
    }
    return;
  }
  for (const b of root.querySelectorAll('[data-status]')) b.setAttribute('aria-checked', String(b.dataset.status === draft.status));
  renderProgress();
  persist();
}

function undo(before) {
  if (draft && root && draft.id === before.id) {
    draft = before;
    draw();
    persist();
  } else {
    store.save(before);
  }
}

function toggleMood(id) {
  const moods = new Set(draft.moods || []);
  if (moods.has(id)) moods.delete(id);
  else moods.add(id);
  draft.moods = MOODS.map((m) => m.id).filter((m) => moods.has(m));
  for (const b of root.querySelectorAll('[data-mood]')) b.setAttribute('aria-pressed', String(moods.has(b.dataset.mood)));
  persist();
}

function setRating(n) {
  draft.rating = draft.rating === n ? 0 : n;
  root.querySelector('[data-stars]').innerHTML = starsHTML(draft.rating);
  persist();
}

async function addToList() {
  if (!draft.title?.trim()) {
    toast('Give it a title first.');
    const edit = root.querySelector('[data-edit]');
    edit.open = true;
    edit.querySelector('[data-info="title"]').focus();
    return;
  }
  const existing = store.findBySource(draft.source);
  if (existing) {
    toast('That title is already in your list.');
    openDetail(existing.id);
    return;
  }
  const saved = await store.save({ ...draft, title: draft.title.trim(), createdAt: Date.now() });
  isNew = false;
  navigator.storage?.persist?.().catch(() => {});
  await closeSheet();
  toast(`Added “${saved.title}”`);
}

async function removeEntry() {
  await saveNow();
  const removed = await store.remove(draft.id);
  await closeSheet();
  if (removed) toast(`Removed “${removed.title}”`, { actionLabel: 'Undo', onAction: () => store.save(removed) });
}

function readTime() {
  const box = root.querySelector('[data-progress] .time-in');
  const get = (k) => Math.max(0, parseInt(box.querySelector(`[data-t="${k}"]`).value, 10) || 0);
  draft.progress = { ...draft.progress, time: get('h') * 3600 + get('m') * 60 + get('s') };
  updateBar();
  persist();
}

function editInfo(input) {
  const key = input.dataset.info;
  const value = input.value.trim();
  const num = parseInt(value, 10);
  if (key === 'title') {
    draft.title = value;
    root.querySelector('[data-hero-title]').innerHTML = titleHTML(value);
  } else if (key === 'year') {
    draft.year = num > 0 ? num : null;
  } else if (key === 'totalEpisodes') {
    draft.totalEpisodes = num > 0 ? num : null;
  } else if (key === 'runtime') {
    draft.runtime = num > 0 ? num : null;
  } else if (key === 'seasons') {
    draft.seasons = value.split(/[^0-9]+/).map(Number).filter((n) => n > 0).map((eps, i) => ({ n: i + 1, eps }));
  }
  root.querySelector('[data-facts]').textContent = facts(draft);
  if (key !== 'title' && key !== 'year') renderProgress();
  persist();
}

// ---- Events ---------------------------------------------------------------

function onClick(ev) {
  const t = ev.target;
  const status = t.closest('[data-status]');
  if (status) return setStatus(status.dataset.status);
  const step = t.closest('[data-step]');
  if (step) return stepEpisode(Number(step.dataset.step));
  const star = t.closest('[data-star]');
  if (star) return setRating(Number(star.dataset.star));
  const mood = t.closest('[data-mood]');
  if (mood) return toggleMood(mood.dataset.mood);
  const act = t.closest('[data-act]')?.dataset.act;
  if (act === 'next') finishEpisode();
  else if (act === 'add') addToList();
  else if (act === 'remove') removeEntry();
  else if (act === 'refresh') refreshInfo();
  return undefined;
}

function onInput(ev) {
  const t = ev.target;
  if (t.dataset.field) {
    draft[t.dataset.field] = t.value;
    persist();
  } else if (t.matches('[data-ep]')) {
    const n = parseInt(t.value, 10);
    if (n >= 1) {
      draft.progress = { ...draft.progress, episode: n };
      updateBar();
      fillEpisodeNameSoon();
      persist();
    }
  } else if (t.matches('input[data-season]')) {
    const n = parseInt(t.value, 10);
    if (n >= 1) {
      draft.progress = { ...draft.progress, season: n };
      updateBar();
      fillEpisodeNameSoon();
      persist();
    }
  } else if (t.dataset.t) {
    readTime();
  } else if (t.dataset.info) {
    editInfo(t);
  }
}

function onChange(ev) {
  const t = ev.target;
  if (t.matches('select[data-season]')) {
    draft.progress = { ...draft.progress, season: Number(t.value), episode: 1, time: 0 };
    renderProgress();
    persist();
  }
}
