// What an entry is, and the small rules around progress, status and moods.
//
// Entry fields (synced):
//   id, kind ('anime' | 'series' | 'movie'), title, altTitle, year, poster,
//   source { name, id, ... }, format, network, genres, ongoing,
//   totalEpisodes (anime), seasons [{ n, eps }] (series), duration (min/episode),
//   runtime (min, movies), status, progress { season, episode, time (seconds) },
//   rating (0–5), moods [ids], notes, where, startedAt, finishedAt,
//   createdAt, updatedAt

import { esc, fmtRuntime, fmtTime, hue8, initials } from './util.js';

export const STATUSES = [
  { id: 'watching', label: 'Watching' },
  { id: 'left', label: 'Left midway' },
  { id: 'planned', label: 'Plan to watch' },
  { id: 'completed', label: 'Completed' },
  { id: 'dropped', label: 'Dropped' },
];
export const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.id, s.label]));
export const SHORT_STATUS = { watching: 'Watching', left: 'Left', planned: 'Planned', completed: 'Completed', dropped: 'Dropped' };

export const KINDS = { anime: 'Anime', series: 'Series', movie: 'Movie' };

/** Vibes you can tag a title with; each one becomes a shelf on the home screen. */
export const MOODS = [
  { id: 'comfort', label: 'Rainy-day comfort', note: 'Warm, easy, familiar' },
  { id: 'feelgood', label: 'Feel-good', note: 'Leaves you smiling' },
  { id: 'slowburn', label: 'Slow burns', note: 'Patient, quiet, rewarding' },
  { id: 'mindbend', label: 'Mind-bending', note: 'Keeps you thinking after' },
  { id: 'tearjerker', label: 'Tearjerkers', note: 'Keep tissues nearby' },
  { id: 'thrill', label: 'Edge of your seat', note: 'Hard to pause' },
  { id: 'funny', label: 'Makes me laugh', note: 'Pure fun' },
  { id: 'soundtrack', label: 'Soundtrack picks', note: 'Worth it for the music' },
];
export const MOOD_LABEL = Object.fromEntries(MOODS.map((m) => [m.id, m.label]));

export const WHERE = ['Netflix', 'Crunchyroll', 'Prime Video', 'Disney+', 'JioHotstar', 'YouTube', 'Apple TV+', 'SonyLIV', 'Zee5', 'Theatre', 'TV', 'Downloaded'];

/** Movies (and anime films) are tracked by time, not by episode. */
export const tracksTime = (e) => e.kind === 'movie' || (e.kind === 'anime' && e.format === 'Movie');

/** Statuses where "where I stopped" matters. */
export const showsProgress = (status) => status === 'watching' || status === 'left' || status === 'dropped';
export const inProgress = (e) => e.status === 'watching' || e.status === 'left';

/** Length in minutes when tracked by time (movies and anime films). */
export const runtimeOf = (e) => e.runtime || (tracksTime(e) ? e.duration : null) || null;

export const seasonEpisodes = (e, season) => e.seasons?.find((s) => s.n === season)?.eps || null;

export function totalEpisodes(e) {
  if (e.kind === 'series') return (e.seasons || []).reduce((n, s) => n + s.eps, 0) || null;
  return e.totalEpisodes || null;
}

export function normalProgress(e) {
  const p = e.progress || {};
  return {
    season: Math.max(1, Number(p.season) || 1),
    episode: Math.max(1, Number(p.episode) || 1),
    time: Math.max(0, Number(p.time) || 0),
  };
}

function episodesBefore(e) {
  const p = normalProgress(e);
  let n = p.episode - 1;
  if (e.kind === 'series') n += (e.seasons || []).filter((s) => s.n < p.season).reduce((sum, s) => sum + s.eps, 0);
  return n;
}

/** Episodes finished, for the "episodes watched" count. */
export function watchedEpisodes(e) {
  if (tracksTime(e)) return 0;
  if (e.status === 'completed') return totalEpisodes(e) || 0;
  if (e.status === 'planned') return 0;
  return episodesBefore(e);
}

/** "S2 · E7 at 12:30", "Ep 7 / 24", "Stopped at 1:12:40 of 2h 49m" */
export function progressLabel(e) {
  const p = normalProgress(e);
  const at = p.time ? ` at ${fmtTime(p.time)}` : '';
  if (tracksTime(e)) {
    const rt = runtimeOf(e);
    if (!p.time) return rt ? fmtRuntime(rt) : 'Not started';
    return `Stopped at ${fmtTime(p.time)}${rt ? ` of ${fmtRuntime(rt)}` : ''}`;
  }
  if (e.kind === 'series') return `S${p.season} · E${p.episode}${at}`;
  return `Ep ${p.episode}${e.totalEpisodes ? ` / ${e.totalEpisodes}` : ''}${at}`;
}

/** Longer, friendlier version for the hero card. */
export function resumeText(e) {
  const p = normalProgress(e);
  if (tracksTime(e)) {
    const rt = runtimeOf(e);
    return p.time ? `Pick up at ${fmtTime(p.time)}${rt ? ` of ${fmtRuntime(rt)}` : ''}` : 'Ready to start';
  }
  const at = p.time ? `, at ${fmtTime(p.time)}` : '';
  if (e.kind === 'series') {
    const inSeason = seasonEpisodes(e, p.season);
    return `Season ${p.season}, episode ${p.episode}${inSeason ? ` of ${inSeason}` : ''}${at}`;
  }
  return `Episode ${p.episode}${e.totalEpisodes ? ` of ${e.totalEpisodes}` : ''}${at}`;
}

/** How far through, from 0 to 1. */
export function progressRatio(e) {
  if (e.status === 'completed') return 1;
  const p = normalProgress(e);
  if (tracksTime(e)) {
    const rt = runtimeOf(e);
    return rt ? Math.min(1, p.time / (rt * 60)) : 0;
  }
  const total = totalEpisodes(e);
  if (!total) return 0;
  const within = e.duration && p.time ? Math.min(1, p.time / (e.duration * 60)) : 0;
  return Math.max(0, Math.min(1, (episodesBefore(e) + within) / total));
}

/** Progress after finishing the current episode; `finished` when it was the last one. */
export function afterEpisode(e) {
  const p = normalProgress(e);
  if (e.kind === 'series') {
    const inSeason = seasonEpisodes(e, p.season);
    if (inSeason && p.episode >= inSeason) {
      const next = (e.seasons || []).filter((s) => s.n > p.season).sort((a, b) => a.n - b.n)[0];
      if (!next) return { progress: { ...p, time: 0 }, finished: !e.ongoing };
      return { progress: { season: next.n, episode: 1, time: 0 }, finished: false };
    }
    return { progress: { ...p, episode: p.episode + 1, time: 0 }, finished: false };
  }
  if (e.totalEpisodes && p.episode >= e.totalEpisodes) return { progress: { ...p, time: 0 }, finished: true };
  return { progress: { ...p, episode: p.episode + 1, time: 0 }, finished: false };
}

/** Short facts: "2023 · 28 eps", "2014 · 2h 49m". */
export function factsLine(e) {
  const bits = [e.year];
  if (tracksTime(e)) {
    if (runtimeOf(e)) bits.push(fmtRuntime(runtimeOf(e)));
  } else if (e.kind === 'series' && e.seasons?.length) {
    bits.push(`${e.seasons.length} season${e.seasons.length > 1 ? 's' : ''}`);
  } else if (e.totalEpisodes) {
    bits.push(`${e.totalEpisodes} eps`);
  }
  return bits.filter(Boolean).join(' · ');
}

/** One line under a title in the list. */
export function cardSubtitle(e) {
  if (showsProgress(e.status)) return progressLabel(e);
  if (e.status === 'completed' && e.rating) return '★'.repeat(e.rating);
  return factsLine(e) || KINDS[e.kind];
}

/** Titles with a subtitle get an editorial italic second half. */
export function titleHTML(title) {
  const t = String(title || 'Untitled');
  const i = t.indexOf(': ');
  if (i > 0 && i < t.length - 2) return `${esc(t.slice(0, i))}<em>${esc(t.slice(i + 1))}</em>`;
  return esc(t);
}

export function posterHTML(e, cls = '') {
  return `<span class="poster ${cls} ph-${hue8(e.title)}"><span class="ph-text">${esc(initials(e.title))}</span>${
    e.poster ? `<img alt="" decoding="async" data-poster="${esc(e.poster)}">` : ''
  }</span>`;
}

/** A thin progress line; with ticks it marks each episode (up to 60). */
export function scrubHTML(e, { ticks = false, cls = '' } = {}) {
  const pct = progressRatio(e);
  let n = 0;
  if (ticks && !tracksTime(e)) {
    n = totalEpisodes(e) || 0;
    if (n < 2 || n > 60) n = 0;
  }
  return `<span class="scrub${cls ? ` ${cls}` : ''}" data-pct="${pct.toFixed(4)}"${n ? ` data-ticks="${n}"` : ''} role="progressbar" aria-label="How far through" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct * 100)}"><i></i></span>`;
}

/** Apply progress values (set through the style API, which the page's security policy allows). */
export function paintScrubs(root) {
  for (const el of root.querySelectorAll('.scrub[data-pct]')) {
    el.style.setProperty('--pct', el.dataset.pct);
    if (el.dataset.ticks) el.style.setProperty('--n', el.dataset.ticks);
  }
}
