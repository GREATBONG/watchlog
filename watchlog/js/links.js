// Reads a shared or pasted link, and any words around it, and works out what
// it points to: the streaming service, any title IDs in the address, a name to
// search for, and a season or episode if one is mentioned.
// No network here: this only reads text.

export const URL_RE = /https?:\/\/[^\s<>"“”‘’]+/gi;
export const hasLink = (s) => new RegExp(URL_RE.source, 'i').test(String(s || ''));

/** Lower-case, no accents or punctuation: for comparing titles. */
export function normalizeTitle(s) {
  return String(s || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const SERVICES = [
  'netflix', 'crunchyroll', 'prime video', 'amazon prime video', 'amazon prime', 'amazon', 'disney\\+', 'disney plus',
  'disney\\+ hotstar', 'jiohotstar', 'jio hotstar', 'hotstar', 'jiocinema', 'hulu', 'hbo max', 'max', 'apple tv\\+', 'apple tv',
  'youtube', 'sonyliv', 'sony liv', 'zee5', 'mx player', 'hidive', 'funimation', 'peacock', 'paramount\\+', 'mubi', 'aha',
];
const SERVICE_ALT = SERVICES.join('|');
const ONLY_SERVICE = new RegExp(`^(?:${SERVICE_ALT})(?:\\s+(?:official site|india|originals?))?$`, 'i');
const TRAILING_SERVICE = new RegExp(`(?:^|\\s+)(?:only\\s+)?(?:on|at|in|from|via|streaming on|now on|exclusively on)\\s+(?:${SERVICE_ALT})\\b.*$`, 'i');
const LEADING_SERVICE = new RegExp(`^(?:${SERVICE_ALT})\\s*[:|–—-]\\s*`, 'i');
const CALL_TO_ACTION = /^(?:hey[,!]?\s+)?(?:check\s+(?:this|it)?\s*out:?|watch(?:ing)?|i'?m\s+watching|i\s+am\s+watching|now\s+(?:watching|streaming|playing)|stream(?:ing)?|have\s+you\s+(?:seen|watched)|you\s+(?:should|have\s+to)\s+watch|look\s+at|found|i\s+found|recommend(?:ed)?:?)\s+/i;
const NOISE_PART = /^(?:watch(?:\s+(?:now|online|free|on\s+.+))?|stream(?:\s+now)?|start\s+watching|official\s+(?:site|trailer)|watch\s+tv\s+shows?\s+online.*|watch\s+movies?\s+online.*)$/i;
const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

const slugWords = (slug) => {
  let s = slug;
  try { s = decodeURIComponent(slug); } catch { /* keep as is */ }
  return s.replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim();
};

function emptyResult() {
  return {
    service: '', kind: '', ids: {}, links: [],
    query: '', slugQuery: '', episodeTitle: '', episodeSlug: '',
    season: null, episode: null,
  };
}

/** Pull season numbers out of slug words like "dark season 2". */
function seasonFromWords(words, out) {
  const m = words.match(/\bseason\s+(\d{1,2})\b/i);
  if (m) {
    out.season ??= Number(m[1]);
    return words.replace(m[0], ' ').replace(/\s+/g, ' ').trim();
  }
  return words;
}

function readUrl(raw, out) {
  let u;
  try { u = new URL(raw); } catch { return; }
  const host = u.hostname.toLowerCase().replace(/^(?:www|m|app|web)\./, '');
  const path = u.pathname;
  let m;
  out.links.push(u.href);

  if (/(^|\.)netflix\.com$/.test(host)) {
    out.service ||= 'Netflix';
    if ((m = path.match(/\/title\/(\d{4,})/))) out.ids.netflix ||= m[1];
    else if (/^\d{4,}$/.test(u.searchParams.get('jbv') || '')) out.ids.netflix ||= u.searchParams.get('jbv');
    else if ((m = path.match(/\/watch\/(\d{4,})/))) out.ids.netflixWatch ||= m[1];
  } else if (/(^|\.)crunchyroll\.com$/.test(host)) {
    out.service ||= 'Crunchyroll';
    out.kind ||= 'anime';
    if ((m = path.match(/\/series\/([A-Z0-9]{6,})(?:\/([^/?#]+))?/i))) {
      out.ids.crunchyroll ||= m[1].toUpperCase();
      if (m[2]) out.slugQuery ||= seasonFromWords(slugWords(m[2]), out);
    } else if ((m = path.match(/\/watch\/[A-Z0-9]{6,}(?:\/([^/?#]+))?/i))) {
      if (m[1]) out.episodeSlug ||= slugWords(m[1]);
    }
  } else if (/(^|\.)primevideo\.com$/.test(host) || /(^|\.)amazon\.[a-z.]+$/.test(host)) {
    out.service ||= 'Prime Video';
    const gti = u.searchParams.get('gti');
    if (gti && /^amzn1\.dv\.gti\./.test(gti)) out.ids.primeGti ||= gti;
    if ((m = path.match(/\/detail\/(?:([^/]+)\/)?([A-Z0-9]{10,})/i))) {
      out.ids.prime ||= m[2];
      if (m[1] && /[a-z]/i.test(m[1]) && !/^[A-Z0-9]{10,}$/.test(m[1])) out.slugQuery ||= seasonFromWords(slugWords(m[1]), out);
    } else if ((m = path.match(/\/(?:([^/]+)\/)?dp\/([A-Z0-9]{10})/i))) {
      out.ids.prime ||= m[2];
      if (m[1] && /[a-z]/i.test(m[1])) out.slugQuery ||= seasonFromWords(slugWords(m[1]), out);
    }
  } else if (/(^|\.)hotstar\.com$/.test(host)) {
    out.service ||= 'JioHotstar';
    if ((m = path.match(/\/(shows|tv|movies)\/([a-z0-9-]+)\/(\d+)/i))) {
      out.kind ||= m[1].toLowerCase() === 'movies' ? 'movie' : 'series';
      out.slugQuery ||= seasonFromWords(slugWords(m[2]), out);
    }
  } else if (/(^|\.)disneyplus\.com$/.test(host)) {
    out.service ||= 'Disney+';
    if ((m = path.match(/\/(movies|series)\/([a-z0-9-]+)\/([A-Za-z0-9]{6,})/i))) {
      const movie = m[1].toLowerCase() === 'movies';
      out.kind ||= movie ? 'movie' : 'series';
      out.ids[movie ? 'disneyMovie' : 'disneySeries'] ||= m[3];
      out.slugQuery ||= slugWords(m[2]);
    }
  } else if (/(^|\.)imdb\.com$/.test(host)) {
    if ((m = path.match(/\/title\/(tt\d{5,})/))) out.ids.imdb ||= m[1];
  } else if (/(^|\.)myanimelist\.net$/.test(host)) {
    out.kind ||= 'anime';
    if ((m = path.match(/\/anime\/(\d+)(?:\/([^/?#]+))?/))) {
      out.ids.mal ||= m[1];
      if (m[2]) out.slugQuery ||= slugWords(m[2]);
    }
  } else if (/(^|\.)anilist\.co$/.test(host)) {
    out.kind ||= 'anime';
    if ((m = path.match(/\/anime\/(\d+)/))) out.ids.anilist ||= m[1];
  } else if (/(^|\.)tvmaze\.com$/.test(host)) {
    if ((m = path.match(/\/shows\/(\d+)/))) out.ids.tvmaze ||= m[1];
  } else if (/(^|\.)apple\.com$/.test(host) && host.startsWith('tv.')) {
    out.service ||= 'Apple TV+';
    if ((m = path.match(/\/(show|movie)\/([a-z0-9-]+)\/umc\./i))) {
      out.kind ||= m[1].toLowerCase() === 'movie' ? 'movie' : 'series';
      out.slugQuery ||= slugWords(m[2]);
    }
  } else if (/(^|\.)(sonyliv\.com|zee5\.com|jiocinema\.com|mxplayer\.in)$/.test(host)) {
    out.service ||= { 'sonyliv.com': 'SonyLIV', 'zee5.com': 'Zee5', 'jiocinema.com': 'JioCinema', 'mxplayer.in': 'MX Player' }[host.match(/(sonyliv\.com|zee5\.com|jiocinema\.com|mxplayer\.in)$/)[1]];
    if (/\/movies?\//i.test(path)) out.kind ||= 'movie';
    else if (/\/(shows|tv-shows|web-series|series)\//i.test(path)) out.kind ||= 'series';
    const slug = path.split('/').filter((p) => /[a-z]{2,}-[a-z]/i.test(p) && !/^(tv-shows|web-series|details)$/i.test(p)).pop();
    if (slug) out.slugQuery ||= seasonFromWords(slugWords(slug.replace(/-\d{4,}$/, '')), out);
  }
}

function readText(raw, out) {
  let t = raw.replace(/\s+/g, ' ').trim();
  if (!t) return;
  let m;
  if ((m = t.match(/\bS(\d{1,2})\s*[:·.-]?\s*E(\d{1,4})\b/i))) {
    out.season ??= Number(m[1]);
    out.episode ??= Number(m[2]);
    t = t.replace(m[0], ' | ');
  }
  if ((m = t.match(/\bseason\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b/i))) {
    out.season ??= Number(m[1]) || WORD_NUMBERS[m[1].toLowerCase()];
    t = t.replace(m[0], ' | ');
  }
  if ((m = t.match(/\b(?:episode|ep\.?)\s*(\d{1,4})\b/i))) {
    out.episode ??= Number(m[1]);
    t = t.replace(m[0], ' | ');
  }

  // A quoted name is the most reliable thing in a share message.
  const quoted = t.match(/[“"«]([^”"»]{2,120})[”"»]/);
  if (quoted) {
    out.query = quoted[1].trim();
    t = t.replace(quoted[0], ' | ');
  }

  // Otherwise split page titles like "Dark | Netflix" or "Watch Frieren - Crunchyroll".
  const parts = t.split(/\s+[|–—-]\s+|\s*\|\s*/)
    .map((p) => p.trim()
      .replace(CALL_TO_ACTION, '')
      .replace(LEADING_SERVICE, '')
      .replace(TRAILING_SERVICE, '')
      .replace(/\s*[!:.,;]+$/, '')
      .replace(/^[\s:–—|·-]+/, '')
      .trim())
    .filter((p) => p.length > 1 && !ONLY_SERVICE.test(p) && !NOISE_PART.test(p) && !/^https?:/i.test(p));

  if (!out.query && parts.length) out.query = parts.shift();
  const same = normalizeTitle(out.query);
  const rest = parts.filter((p) => normalizeTitle(p) !== same);
  if (rest.length && (out.episode || out.service === 'Crunchyroll' || out.episodeSlug)) out.episodeTitle = rest[0];
}

/**
 * Read what was shared or pasted. Accepts the three fields a share sheet sends.
 * Returns { service, kind, ids, query, episodeTitle, episodeSlug, season, episode, links }.
 */
export function parseShared({ title = '', text = '', url = '' } = {}) {
  const out = emptyResult();
  const blob = [title, text, url].filter(Boolean).join('\n');
  const urls = [...new Set((blob.match(URL_RE) || []).map((u) => u.replace(/[).,!?;:'"]+$/, '')))];
  for (const u of urls) readUrl(u, out);
  readText([title, text].filter(Boolean).join(' | ').replace(URL_RE, ' '), out);
  if (!out.query && out.slugQuery) out.query = out.slugQuery;
  if (out.query && ONLY_SERVICE.test(out.query)) out.query = '';
  return out;
}

export const hasIds = (parsed) => Object.keys(parsed.ids).some((k) => k !== 'netflixWatch' && parsed.ids[k]);
