// Looks up titles, posters, synopses and episode names on public databases:
//   anime  → AniList (episode names from AniList, or Kitsu as a fallback)
//   series → TVmaze
//   movies → Wikipedia (+ Wikidata for the runtime)
// Only the words you search for, or a title's ID, are sent. Never your list.
// No accounts, cookies, API keys or referrers are used.

import { htmlToText } from './util.js';
import { db } from './db.js';

const ANILIST = 'https://graphql.anilist.co';
const KITSU = 'https://kitsu.io/api/edge';
const TVMAZE = 'https://api.tvmaze.com';
const WIKI = 'https://en.wikipedia.org/w/api.php';
const WIKIDATA = 'https://www.wikidata.org/w/api.php';

export const SOURCE_NAMES = { anime: 'AniList', series: 'TVmaze', movie: 'Wikipedia' };

async function getJSON(url, init = {}) {
  const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', ...init });
  if (!res.ok) {
    const err = new Error(res.status === 429 ? 'Too many searches in a short time. Wait a moment.' : `Lookup failed (${res.status})`);
    err.status = res.status;
    err.retryAfter = Number(res.headers.get('Retry-After')) || 0;
    throw err;
  }
  return res.json();
}

async function anilist(query, variables, signal) {
  const r = await getJSON(ANILIST, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (r.errors?.length) throw new Error(r.errors[0].message);
  return r.data;
}

const ANIME_FORMAT = { TV: 'TV', TV_SHORT: 'TV short', MOVIE: 'Movie', SPECIAL: 'Special', OVA: 'OVA', ONA: 'ONA', MUSIC: 'Music' };
const year = (s) => {
  const m = String(s || '').match(/\b(1[89]\d\d|20\d\d)\b/);
  return m ? Number(m[1]) : null;
};

export function search(kind, q, signal) {
  if (kind === 'anime') return searchAnime(q, signal);
  if (kind === 'animeFilm') return searchAnimeFilms(q, signal);
  if (kind === 'series') return searchSeries(q, signal);
  return searchMovies(q, signal);
}

const ANIME_FIELDS = 'id idMal title{romaji english} synonyms format episodes duration status seasonYear startDate{year} genres coverImage{large}';

function mapAnime(m) {
  const y = m.seasonYear || m.startDate?.year || null;
  const format = ANIME_FORMAT[m.format] || '';
  const ongoing = m.status === 'RELEASING';
  return {
    kind: 'anime',
    title: m.title.english || m.title.romaji,
    altTitle: m.title.english && m.title.romaji && m.title.romaji !== m.title.english ? m.title.romaji : '',
    otherTitles: m.synonyms || [],
    year: y,
    poster: m.coverImage?.large || '',
    source: { name: 'anilist', id: m.id, mal: m.idMal || null },
    format,
    totalEpisodes: m.episodes || null,
    duration: m.duration || null,
    genres: (m.genres || []).slice(0, 3),
    ongoing,
    subtitle: [format, m.episodes ? `${m.episodes} episode${m.episodes > 1 ? 's' : ''}` : ongoing ? 'Airing' : '', y].filter(Boolean).join(' · '),
  };
}

async function searchAnime(q, signal, { format } = {}) {
  const data = await anilist(
    `query($q:String,$f:MediaFormat){Page(perPage:15){media(search:$q,type:ANIME,format:$f,isAdult:false,sort:SEARCH_MATCH){${ANIME_FIELDS}}}}`,
    { q, f: format || undefined },
    signal,
  );
  return data.Page.media.map(mapAnime);
}

/** One anime by its AniList ID, or by its MyAnimeList ID. */
export async function animeById({ anilist: id, mal } = {}, signal) {
  const data = await anilist(
    `query($id:Int,$mal:Int){Media(id:$id,idMal:$mal,type:ANIME){${ANIME_FIELDS} isAdult}}`,
    { id: id ? Number(id) : undefined, mal: mal ? Number(mal) : undefined },
    signal,
  );
  return data.Media && !data.Media.isAdult ? mapAnime(data.Media) : null;
}

function mapShow(s) {
  const y = year(s.premiered);
  const network = s.webChannel?.name || s.network?.name || '';
  const ongoing = s.status === 'Running';
  return {
    kind: 'series',
    title: s.name,
    altTitle: '',
    year: y,
    poster: s.image?.medium || '',
    source: { name: 'tvmaze', id: s.id },
    network,
    genres: (s.genres || []).slice(0, 3),
    looksAnime: s.type === 'Animation' && (s.genres || []).includes('Anime'),
    duration: s.runtime || s.averageRuntime || null,
    ongoing,
    subtitle: [network, y, ongoing ? 'Still running' : ''].filter(Boolean).join(' · '),
  };
}

async function searchSeries(q, signal) {
  const list = await getJSON(`${TVMAZE}/search/shows?q=${encodeURIComponent(q)}`, { signal });
  return list.map(({ show }) => mapShow(show));
}

/** One show by its TVmaze ID, or by its IMDb ID. */
export async function showById({ tvmaze, imdb } = {}, signal) {
  try {
    const url = tvmaze ? `${TVMAZE}/shows/${Number(tvmaze)}` : `${TVMAZE}/lookup/shows?imdb=${encodeURIComponent(imdb)}`;
    return mapShow(await getJSON(url, { signal }));
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

const MOVIE_PROPS = {
  prop: 'pageimages|description|pageprops', piprop: 'thumbnail', pithumbsize: '300', pilicense: 'any', ppprop: 'wikibase_item',
};

function mapMoviePage(p) {
  const description = p.description || '';
  return {
    kind: 'movie',
    title: p.title.replace(/\s*\([^()]*\bfilm\)$/i, ''),
    altTitle: '',
    year: year(description) || year(p.title),
    poster: p.thumbnail?.source ? p.thumbnail.source.split('?')[0] : '',
    source: { name: 'wikipedia', id: p.pageid, wd: p.pageprops?.wikibase_item || null, page: p.title },
    genres: [],
    subtitle: description,
  };
}

async function searchMovies(q, signal) {
  const params = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', origin: '*',
    generator: 'search', gsrsearch: `${q} hastemplate:"Infobox film"`, gsrlimit: '15', ...MOVIE_PROPS,
  });
  const data = await getJSON(`${WIKI}?${params}`, { signal });
  return (data.query?.pages || []).sort((a, b) => a.index - b.index).map(mapMoviePage);
}

/** One movie by its English Wikipedia article title. */
export async function movieByPage(page, signal) {
  const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', redirects: '1', titles: page, ...MOVIE_PROPS });
  const data = await getJSON(`${WIKI}?${params}`, { signal });
  const p = data.query?.pages?.[0];
  return p && !p.missing ? mapMoviePage(p) : null;
}

/** Anime films only (for movies that aren't on Wikipedia's film list). */
export const searchAnimeFilms = (q, signal) => searchAnime(q, signal, { format: 'MOVIE' });

// ---- Wikidata: turns a streaming service's title ID into catalogue IDs ----

export const WD = {
  netflix: 'P1874', crunchyroll: 'P11330', prime: 'P8055', primeVideo: 'P14440', primeGti: 'P14462',
  disneyMovie: 'P7595', disneySeries: 'P7596', imdb: 'P345',
};
const WD_FILM = new Set(['Q11424', 'Q24869', 'Q202866', 'Q20650540', 'Q506240', 'Q93204', 'Q226730', 'Q24862', 'Q17517379', 'Q130232', 'Q1257444', 'Q1054574']);
const WD_ANIME = new Set(['Q63952888', 'Q1107', 'Q20650540', 'Q100269041', 'Q113687694', 'Q1047299']);

/** The Wikidata item that has this ID (for example a Netflix title number), or null. */
export async function wikidataByExternalId(property, value, signal) {
  const search = new URLSearchParams({ action: 'query', list: 'search', srlimit: '1', format: 'json', origin: '*', srsearch: `haswbstatement:${property}=${value}` });
  const found = await getJSON(`${WIKIDATA}?${search}`, { signal });
  const qid = found.query?.search?.[0]?.title;
  if (!qid) return null;
  const params = new URLSearchParams({ action: 'wbgetentities', ids: qid, props: 'labels|claims|sitelinks', languages: 'en', sitefilter: 'enwiki', format: 'json', origin: '*' });
  const d = await getJSON(`${WIKIDATA}?${params}`, { signal });
  const e = d.entities?.[qid];
  if (!e) return null;
  const vals = (p) => (e.claims?.[p] || []).map((c) => {
    const v = c.mainsnak?.datavalue?.value;
    return v && typeof v === 'object' ? v.id || v.text : v;
  }).filter(Boolean);
  const types = vals('P31');
  const anilistId = vals('P8729')[0] || null;
  const malId = vals('P4086')[0] || null;
  return {
    qid,
    label: e.labels?.en?.value || '',
    enwiki: e.sitelinks?.enwiki?.title || '',
    imdb: vals('P345')[0] || null,
    tvmaze: vals('P8600')[0] || null,
    anilist: anilistId,
    mal: malId,
    isFilm: types.some((t) => WD_FILM.has(t)),
    isAnime: types.some((t) => WD_ANIME.has(t)) || Boolean(anilistId || malId),
  };
}

// ---- Details (synopsis, episode names, episode counts) -------------------

export function metaKey(entry) {
  const s = entry?.source;
  return s?.name && s.name !== 'manual' && s.id != null ? `${s.name}:${s.id}` : null;
}

export function sourceLink(entry) {
  const s = entry.source || {};
  if (s.name === 'anilist') return { label: 'AniList', url: `https://anilist.co/anime/${s.id}` };
  if (s.name === 'tvmaze') return { label: 'TVmaze', url: `https://www.tvmaze.com/shows/${s.id}` };
  if (s.name === 'wikipedia') return { label: 'Wikipedia', url: `https://en.wikipedia.org/?curid=${s.id}` };
  return null;
}

async function fetchDetails(entry) {
  const s = entry.source;
  if (s.name === 'anilist') {
    const { Media: m } = await anilist(
      'query($id:Int){Media(id:$id){description(asHtml:false) episodes duration status nextAiringEpisode{episode} streamingEpisodes{title}}}',
      { id: s.id },
    );
    const names = {};
    for (const ep of m.streamingEpisodes || []) {
      const x = /^Episode\s+(\d+)\s*[-–:]\s*(.+)$/i.exec(ep.title || '');
      if (x) names[x[1]] = x[2].trim();
    }
    return {
      synopsis: htmlToText(m.description),
      episodeNames: names,
      patch: { totalEpisodes: m.episodes || entry.totalEpisodes || null, duration: m.duration || entry.duration || null, ongoing: m.status === 'RELEASING' },
    };
  }
  if (s.name === 'tvmaze') {
    const show = await getJSON(`${TVMAZE}/shows/${s.id}?embed=episodes`);
    const names = {};
    const counts = {};
    for (const ep of show._embedded?.episodes || []) {
      if (!ep.season || !ep.number) continue;
      names[`${ep.season}:${ep.number}`] = ep.name;
      counts[ep.season] = Math.max(counts[ep.season] || 0, ep.number);
    }
    const seasons = Object.keys(counts).map(Number).sort((a, b) => a - b).map((n) => ({ n, eps: counts[n] }));
    return {
      synopsis: htmlToText(show.summary),
      episodeNames: names,
      patch: { seasons, ongoing: show.status === 'Running', duration: show.runtime || show.averageRuntime || entry.duration || null },
    };
  }
  if (s.name === 'wikipedia') {
    const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', prop: 'extracts', exintro: '1', explaintext: '1', pageids: String(s.id) });
    const d = await getJSON(`${WIKI}?${params}`);
    let runtime = null;
    if (s.wd) {
      try { runtime = await wikidataRuntime(s.wd); } catch { /* runtime is optional */ }
    }
    return { synopsis: (d.query?.pages?.[0]?.extract || '').trim(), episodeNames: {}, patch: runtime ? { runtime } : {} };
  }
  return null;
}

async function wikidataRuntime(qid) {
  const params = new URLSearchParams({ action: 'wbgetentities', ids: qid, props: 'claims', format: 'json', origin: '*' });
  const d = await getJSON(`${WIKIDATA}?${params}`);
  const v = d.entities?.[qid]?.claims?.P2047?.[0]?.mainsnak?.datavalue?.value;
  if (!v) return null;
  const amount = Math.abs(parseFloat(v.amount));
  const unit = String(v.unit).split('/').pop();
  const minutes = unit === 'Q7727' ? amount : unit === 'Q25235' ? amount * 60 : unit === 'Q11574' ? amount / 60 : null;
  return minutes ? Math.round(minutes) : null;
}

const failedAt = new Map();
const RETRY_AFTER = 5 * 60 * 1000;

/** Cached details for a title; downloads them if missing or stale (or when forced). */
export async function loadDetails(entry, { force = false, maxAgeDays = null } = {}) {
  const key = metaKey(entry);
  if (!key) return null;
  const cached = await db.get('meta', key);
  const stale = cached && maxAgeDays != null && Date.now() - (cached.fetchedAt || 0) > maxAgeDays * 86400000;
  if (cached && !force && !stale) return cached;
  if (!force && Date.now() - (failedAt.get(key) || 0) < RETRY_AFTER) return cached || null;
  try {
    const d = await fetchDetails(entry);
    const meta = {
      ...(cached || {}),
      key,
      synopsis: d.synopsis,
      episodeNames: { ...(cached?.episodeNames || {}), ...d.episodeNames },
      patch: d.patch,
      fetchedAt: Date.now(),
    };
    await db.put('meta', meta);
    return meta;
  } catch {
    failedAt.set(key, Date.now());
    return cached || null;
  }
}

async function kitsuIdFromMal(mal) {
  const url = `${KITSU}/mappings?filter%5BexternalSite%5D=myanimelist%2Fanime&filter%5BexternalId%5D=${mal}&include=item`;
  const d = await getJSON(url, { headers: { Accept: 'application/vnd.api+json' } });
  const item = (d.included || []).find((i) => i.type === 'anime');
  return item ? item.id : '';
}

/** The name of an episode, or '' if no database knows it. */
export async function episodeName(entry, season, episode) {
  const key = metaKey(entry);
  if (!key || !episode) return '';
  let meta = await loadDetails(entry);
  if (!meta) return '';
  if (entry.source.name === 'tvmaze') return meta.episodeNames?.[`${season}:${episode}`] || '';
  if (entry.source.name !== 'anilist') return '';

  const known = meta.episodeNames?.[episode];
  if (known || !entry.source.mal) return known || '';

  // Fall back to Kitsu, 20 episodes at a time.
  const page = Math.floor((episode - 1) / 20);
  if (meta.kitsuId === '' || meta.kitsuPages?.includes(page)) return '';
  if (Date.now() - (failedAt.get(`kitsu:${key}`) || 0) < RETRY_AFTER) return '';
  try {
    const kitsuId = meta.kitsuId ?? (await kitsuIdFromMal(entry.source.mal));
    meta = { ...((await db.get('meta', key)) || meta), kitsuId };
    if (kitsuId) {
      const url = `${KITSU}/anime/${kitsuId}/episodes?page%5Blimit%5D=20&page%5Boffset%5D=${page * 20}&sort=number&fields%5Bepisodes%5D=number,canonicalTitle`;
      const d = await getJSON(url, { headers: { Accept: 'application/vnd.api+json' } });
      const names = { ...(meta.episodeNames || {}) };
      for (const ep of d.data || []) {
        const { number, canonicalTitle } = ep.attributes || {};
        if (number && canonicalTitle && !/^Episode\s+\d+$/i.test(canonicalTitle)) names[number] = canonicalTitle;
      }
      meta = { ...meta, episodeNames: names, kitsuPages: [...(meta.kitsuPages || []), page] };
    }
    await db.put('meta', meta);
    return meta.episodeNames?.[episode] || '';
  } catch {
    failedAt.set(`kitsu:${key}`, Date.now());
    return '';
  }
}
