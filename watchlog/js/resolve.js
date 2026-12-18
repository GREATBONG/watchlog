// Turns what links.js read (or a name from a viewing history) into one title
// from AniList, TVmaze or Wikipedia, plus the episode if we can tell.
// Only IDs and names are sent to those sites, never your list.

import { WD, animeById, loadDetails, movieByPage, search, showById, wikidataByExternalId } from './lookup.js';
import { normalizeTitle } from './links.js';

/** How well a search result matches a name: 3 exact, 2 close, 0 not really. */
export function matchScore(result, name) {
  const want = normalizeTitle(name);
  if (!want) return 0;
  const raw = [result.title, result.altTitle, ...(result.otherTitles || [])].filter(Boolean);
  const names = raw.map(normalizeTitle).filter(Boolean);
  if (names.includes(want)) return 3;
  // "Frieren" for "Frieren: Beyond Journey's End"
  if (raw.some((t) => t.includes(':') && normalizeTitle(t.split(':')[0]) === want)) return 2;
  const close = names.some((n) => {
    const [short, long] = n.length < want.length ? [n, want] : [want, n];
    return short.length >= 3 && long.startsWith(short) && short.length / long.length >= 0.45 && /^\s|^$/.test(long.slice(short.length, short.length + 1));
  });
  return close ? 2 : 0;
}

export function bestMatch(results, name) {
  let best = null;
  let bestScore = 0;
  for (const r of results) {
    const s = matchScore(r, name);
    if (s > bestScore) {
      best = r;
      bestScore = s;
      if (s === 3) break;
    }
  }
  return best ? { match: best, score: bestScore } : null;
}

const cleanWikiTitle = (t) => t.replace(/\s*\((?:[^()]*\b(?:TV series|series|film|anime|miniseries|web series))\)$/i, '');

/** A Wikidata item → one title from our catalogues. */
async function fromWikidata(item, signal) {
  const name = cleanWikiTitle(item.enwiki || item.label);
  if (item.isAnime) {
    if (item.anilist || item.mal) {
      const a = await animeById({ anilist: item.anilist, mal: item.anilist ? null : item.mal }, signal).catch(() => null);
      if (a) return a;
    }
    const found = bestMatch(await search(item.isFilm ? 'animeFilm' : 'anime', name, signal), name);
    if (found) return found.match;
  }
  if (item.isFilm) {
    if (item.enwiki) {
      const m = await movieByPage(item.enwiki, signal);
      if (m) return m;
    }
    const found = bestMatch(await search('movie', name, signal), name);
    return found?.match || null;
  }
  if (item.tvmaze || item.imdb) {
    const s = await showById({ tvmaze: item.tvmaze, imdb: item.tvmaze ? null : item.imdb }, signal).catch(() => null);
    if (s) return s;
  }
  const found = bestMatch(await search('series', name, signal), name);
  return found?.match || null;
}

const ORDER = {
  anime: ['anime', 'series', 'movie'],
  series: ['series', 'anime', 'movie'],
  show: ['series', 'anime'],
  movie: ['movie', 'animeFilm'],
  '': ['series', 'anime', 'movie'],
};

/**
 * Search by name across catalogues, in the most likely order for this kind.
 * Returns { match, score, kind, results } — match is null when nothing is close.
 */
export async function findByName(name, kindHint = '', signal) {
  let firstSeen = null; // results from the first catalogue, to show if nothing matches
  let close = null; // the first close (not exact) match
  for (const kind of ORDER[kindHint] || ORDER['']) {
    let results;
    try {
      results = await search(kind, name, signal);
    } catch (e) {
      if (e.name === 'AbortError' || e.status === 429) throw e;
      continue;
    }
    firstSeen ??= { kind: kind === 'animeFilm' ? 'movie' : kind, results };
    let found = bestMatch(results, name);
    if (!found) continue;
    // Anime are on TVmaze too; prefer AniList for them when it knows the show.
    if (found.match.kind === 'series' && found.match.looksAnime && kindHint !== 'series') {
      try {
        const anime = bestMatch(await search('anime', name, signal), name);
        if (anime && anime.score >= found.score) found = anime;
      } catch (e) {
        if (e.name === 'AbortError') throw e;
      }
    }
    if (found.score === 3) return { ...found, kind: found.match.kind, results };
    close ??= { ...found, kind: found.match.kind, results };
  }
  return close || { match: null, score: 0, kind: firstSeen?.kind || kindHint || 'series', results: firstSeen?.results || [] };
}

/** Find the season and episode an episode name belongs to. */
export async function episodeByName(match, name, seasonHint = null) {
  const want = normalizeTitle(name);
  if (!want || !match?.source) return null;
  const meta = await loadDetails(match).catch(() => null);
  const names = meta?.episodeNames || {};
  let fallback = null;
  for (const [key, value] of Object.entries(names)) {
    if (normalizeTitle(value) !== want) continue;
    const [s, e] = key.includes(':') ? key.split(':').map(Number) : [1, Number(key)];
    if (!seasonHint || s === seasonHint) return { season: s, episode: e };
    fallback ??= { season: s, episode: e };
  }
  return fallback;
}

/**
 * Work out the title (and episode) behind a shared or pasted link.
 * Returns { match, confident, kind, query, progress }.
 */
export async function resolveShared(parsed, signal) {
  const { ids } = parsed;
  let match = null;

  if (ids.anilist || ids.mal) match = await animeById({ anilist: ids.anilist, mal: ids.anilist ? null : ids.mal }, signal).catch(() => null);
  if (!match && ids.tvmaze) match = await showById({ tvmaze: ids.tvmaze }, signal).catch(() => null);

  const tries = [
    ['netflix', WD.netflix], ['crunchyroll', WD.crunchyroll], ['prime', WD.prime], ['prime', WD.primeVideo],
    ['primeGti', WD.primeGti], ['disneySeries', WD.disneySeries], ['disneyMovie', WD.disneyMovie], ['imdb', WD.imdb],
  ];
  for (const [key, prop] of tries) {
    if (match || !ids[key]) continue;
    try {
      const item = await wikidataByExternalId(prop, ids[key], signal);
      if (item) match = await fromWikidata(item, signal);
    } catch (e) {
      if (e.name === 'AbortError') throw e;
    }
  }
  if (!match && ids.imdb) match = await showById({ imdb: ids.imdb }, signal).catch(() => null);

  let confident = Boolean(match);
  let kind = match?.kind || parsed.kind || '';
  if (!match && parsed.query) {
    const found = await findByName(parsed.query, parsed.kind, signal);
    kind = found.kind;
    if (found.match && found.score >= 2) {
      match = found.match;
      confident = found.score === 3 || Boolean(parsed.service);
    }
  }

  let progress = null;
  if (match && match.kind !== 'movie' && match.format !== 'Movie') {
    if (parsed.episode) {
      progress = { season: match.kind === 'series' ? parsed.season || 1 : 1, episode: parsed.episode };
    } else {
      for (const name of [parsed.episodeTitle, parsed.episodeSlug].filter(Boolean)) {
        progress = await episodeByName(match, name, parsed.season).catch(() => null);
        if (progress) break;
      }
    }
    if (!progress && parsed.season && match.kind === 'series') progress = { season: parsed.season, episode: 1 };
  }

  return { match, confident, kind: kind || 'series', query: parsed.query || match?.title || '', progress };
}
