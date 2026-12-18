// Reads a Netflix viewing-history file, on this device only. Two kinds work:
//  • NetflixViewingHistory.csv  (Account → Profile → Viewing activity → Download all)
//    columns: Title, Date — newest first, e.g. "Dark: Season 2: Lost and Found","17/04/24"
//  • ViewingActivity.csv from "Download your personal information"
//    columns include Profile Name, Start Time, Duration, Title, Supplemental Video Type, Bookmark
// Nothing in this file goes online.

import { normalizeTitle } from './links.js';

/** Minimal CSV reader: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
const SEASON_PART = /^(?:season|series|part|volume|vol\.?|book|collection)\s+(\d{1,2}|[ivx]{1,4}|one|two|three|four|five|six|seven|eight|nine|ten)$/i;
const ONE_SEASON_PART = /^(?:limited series|miniseries|mini-series|the series)$/i;

function toNumber(word) {
  const w = word.toLowerCase();
  return Number(w) || WORD_NUMBERS[w] || ROMAN[w] || null;
}

/** "Dark: Season 2: Lost and Found" → { show: 'Dark', season: 2, episodeTitle: 'Lost and Found' } */
export function splitNetflixTitle(full) {
  const parts = String(full).split(': ');
  for (let i = 1; i < parts.length - 1; i++) {
    const p = parts[i].trim();
    const show = parts.slice(0, i).join(': ');
    let season = null;
    let m;
    if ((m = p.match(SEASON_PART))) season = toNumber(m[1]);
    else if (ONE_SEASON_PART.test(p)) season = 1;
    else if ((m = p.match(/^(.+?)\s+(\d{1,2})$/)) && normalizeTitle(m[1]) === normalizeTitle(show)) season = Number(m[2]); // "Stranger Things: Stranger Things 4: …"
    else if (normalizeTitle(p) === normalizeTitle(show)) season = 1; // "Squid Game: Squid Game: …"
    if (season) return { show, season, episodeTitle: parts.slice(i + 1).join(': ').trim() };
  }
  return null;
}

// ---- Dates ------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
const fullYear = (y) => (y < 100 ? 2000 + y : y);

function toISO(y, m, d) {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1990)) return '';
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Netflix writes dates in the account's local style. Work out which one from the whole file. */
function dateReader(raws) {
  const split = raws.map((r) => String(r).trim().split(/[/.\-\s]+/).map(Number));
  if (split.some((p) => p[0] > 31)) return (r) => { const [y, m, d] = String(r).trim().split(/[/.\-\s]+/).map(Number); return toISO(y, m, d); };
  const dmy = (p) => toISO(fullYear(p[2]), p[1], p[0]);
  const mdy = (p) => toISO(fullYear(p[2]), p[0], p[1]);
  let order;
  if (split.some((p) => p[0] > 12)) order = dmy;
  else if (split.some((p) => p[1] > 12)) order = mdy;
  else {
    // Still unsure: the file is newest-first, so pick the reading that keeps it that way.
    const misses = (fn) => split.reduce((n, p, i) => (i && fn(p) > fn(split[i - 1]) ? n + 1 : n), 0);
    order = misses(mdy) < misses(dmy) ? mdy : dmy;
  }
  return (r) => order(String(r).trim().split(/[/.\-\s]+/).map(Number));
}

function seconds(hms) {
  const p = String(hms || '').split(':').map(Number);
  if (p.length !== 3 || p.some((n) => Number.isNaN(n))) return 0;
  return p[0] * 3600 + p[1] * 60 + p[2];
}

// ---- Reading the file ---------------------------------------------------------

/**
 * Read a Netflix history file.
 * Returns { profiles, needsProfile, items, rows } where each item is
 *   { key, title, kind: 'show'|'movie'|'unknown', plays, firstDate, lastDate,
 *     last: { season, episodeTitle, bookmark }, episodesBySeason: { [season]: count } }
 * Items are ordered most recently watched first.
 */
export function readNetflixHistory(text, { profile = null } = {}) {
  const table = parseCSV(text);
  if (!table.length) throw new Error('empty');
  const head = table[0].map((h) => h.trim().toLowerCase());
  const col = (name) => head.indexOf(name);
  const iTitle = col('title');
  if (iTitle < 0) throw new Error('not a Netflix history file');

  let plays = [];
  let profiles = [];
  if (col('start time') >= 0) {
    const iProfile = col('profile name');
    const iStart = col('start time');
    const iDuration = col('duration');
    const iExtra = col('supplemental video type');
    const iBookmark = col('latest bookmark') >= 0 ? col('latest bookmark') : col('bookmark');
    const body = table.slice(1);
    profiles = [...new Set(body.map((r) => (r[iProfile] || '').trim()).filter(Boolean))];
    if (profiles.length > 1 && !profile) return { profiles, needsProfile: true, items: [], rows: 0 };
    plays = body
      .filter((r) => (!profile || (r[iProfile] || '').trim() === profile)
        && !(iExtra >= 0 && (r[iExtra] || '').trim())
        && !(iDuration >= 0 && seconds(r[iDuration]) > 0 && seconds(r[iDuration]) < 120)
        && (r[iTitle] || '').trim())
      .map((r) => ({ title: r[iTitle].trim(), stamp: (r[iStart] || '').trim(), date: (r[iStart] || '').slice(0, 10), bookmark: iBookmark >= 0 ? seconds(r[iBookmark]) : 0 }))
      .sort((a, b) => (a.stamp < b.stamp ? 1 : a.stamp > b.stamp ? -1 : 0));
  } else {
    const iDate = col('date');
    const body = table.slice(1).filter((r) => (r[iTitle] || '').trim());
    const readDate = iDate >= 0 ? dateReader(body.map((r) => r[iDate] || '')) : () => '';
    plays = body.map((r) => ({ title: r[iTitle].trim(), date: readDate(r[iDate] || ''), bookmark: 0 }));
  }

  // Group plays (newest first) into titles.
  const items = new Map();
  const loose = [];
  const add = (key, base) => {
    if (!items.has(key)) items.set(key, { key, plays: 0, firstDate: '', lastDate: '', episodesBySeason: {}, seen: new Set(), last: null, ...base });
    return items.get(key);
  };
  const note = (item, play, ep) => {
    item.plays++;
    if (!item.lastDate && play.date) item.lastDate = play.date;
    if (play.date) item.firstDate = play.date;
    if (ep) {
      const id = `${ep.season}:${normalizeTitle(ep.episodeTitle)}`;
      if (!item.seen.has(id)) {
        item.seen.add(id);
        item.episodesBySeason[ep.season] = (item.episodesBySeason[ep.season] || 0) + 1;
      }
      item.last ??= { season: ep.season, episodeTitle: ep.episodeTitle, bookmark: play.bookmark };
    } else item.last ??= { season: null, episodeTitle: '', bookmark: play.bookmark };
  };

  plays.forEach((play, order) => {
    const ep = splitNetflixTitle(play.title);
    if (ep) {
      const item = add(`show:${normalizeTitle(ep.show)}`, { title: ep.show, kind: 'show', order });
      note(item, play, ep);
    } else loose.push({ play, order });
  });

  // Titles without a season marker: "Show: Episode" when the same name has several
  // different episodes, otherwise most likely a movie.
  const byPrefix = new Map();
  for (const l of loose) {
    const parts = l.play.title.split(': ');
    if (parts.length < 2) continue;
    const k = normalizeTitle(parts[0]);
    if (!byPrefix.has(k)) byPrefix.set(k, new Set());
    byPrefix.get(k).add(normalizeTitle(parts.slice(1).join(': ')));
  }
  for (const { play, order } of loose) {
    const parts = play.title.split(': ');
    const prefix = parts.length > 1 ? normalizeTitle(parts[0]) : '';
    if (prefix && (items.has(`show:${prefix}`) || byPrefix.get(prefix)?.size > 1)) {
      const item = add(`show:${prefix}`, { title: parts[0], kind: 'show', order });
      note(item, play, { season: 1, episodeTitle: parts.slice(1).join(': ') });
    } else {
      const item = add(`title:${normalizeTitle(play.title)}`, { title: play.title, kind: parts.length > 1 ? 'unknown' : 'movie', order });
      note(item, play, null);
    }
  }

  const list = [...items.values()]
    .sort((a, b) => a.order - b.order)
    .map(({ seen, order, ...item }) => item);
  return { profiles, needsProfile: false, items: list, rows: plays.length };
}
