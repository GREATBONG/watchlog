import test from 'node:test';
import assert from 'node:assert/strict';
import { hasIds, hasLink, normalizeTitle, parseShared } from '../watchlog/js/links.js';

test('Netflix share message: quoted name and title ID', () => {
  const p = parseShared({ text: 'Check out "Dark" on Netflix\nhttps://www.netflix.com/title/80100172' });
  assert.equal(p.service, 'Netflix');
  assert.equal(p.ids.netflix, '80100172');
  assert.equal(p.query, 'Dark');
  assert.ok(hasIds(p));
});

test('Bare Netflix links, with country and tracking bits', () => {
  assert.equal(parseShared({ url: 'https://www.netflix.com/in/title/80100172?s=a&trkid=123' }).ids.netflix, '80100172');
  assert.equal(parseShared({ text: 'https://www.netflix.com/browse?jbv=80100172' }).ids.netflix, '80100172');
  const only = parseShared({ text: 'Netflix https://www.netflix.com/title/80100172' });
  assert.equal(only.query, '');
});

test('Crunchyroll series link gives an ID, a name and the anime kind', () => {
  const p = parseShared({ url: 'https://www.crunchyroll.com/series/GG5H5XQX4/frieren-beyond-journeys-end' });
  assert.equal(p.ids.crunchyroll, 'GG5H5XQX4');
  assert.equal(p.kind, 'anime');
  assert.equal(p.query, 'frieren beyond journeys end');
});

test('Crunchyroll episode share: show name, episode number and episode name', () => {
  const p = parseShared({
    title: 'Frieren: Beyond Journey’s End Episode 7 - Like a Fairy Tale',
    url: 'https://www.crunchyroll.com/watch/GEVUZ0X1Q/like-a-fairy-tale',
  });
  assert.equal(p.query, 'Frieren: Beyond Journey’s End');
  assert.equal(p.episode, 7);
  assert.equal(p.episodeTitle, 'Like a Fairy Tale');
  assert.equal(p.episodeSlug, 'like a fairy tale');
});

test('Repeating the show name is not taken as an episode name', () => {
  const p = parseShared({ title: 'Frieren', text: 'Watch Frieren on Crunchyroll https://www.crunchyroll.com/series/GG5H5XQX4/frieren' });
  assert.equal(p.query, 'Frieren');
  assert.equal(p.episodeTitle, '');
});

test('JioHotstar, Prime Video, IMDb and MyAnimeList links', () => {
  const h = parseShared({ text: 'https://www.hotstar.com/in/shows/the-night-manager/1260117386' });
  assert.equal(h.kind, 'series');
  assert.equal(h.query, 'the night manager');

  const pv = parseShared({ text: 'Watch The Boys - Season 2 on Prime Video https://www.primevideo.com/detail/0KRGHGZCHKS920ZQGY5LBRF7MA/' });
  assert.equal(pv.ids.prime, '0KRGHGZCHKS920ZQGY5LBRF7MA');
  assert.equal(pv.query, 'The Boys');
  assert.equal(pv.season, 2);

  assert.equal(parseShared({ text: 'https://www.imdb.com/title/tt5753856/' }).ids.imdb, 'tt5753856');

  const mal = parseShared({ text: 'https://myanimelist.net/anime/52991/Sousou_no_Frieren' });
  assert.equal(mal.ids.mal, '52991');
  assert.equal(mal.query, 'Sousou no Frieren');
});

test('Plain words: S2E4 and page titles', () => {
  const a = parseShared({ text: 'Dark S2E4' });
  assert.deepEqual([a.query, a.season, a.episode], ['Dark', 2, 4]);
  assert.equal(parseShared({ title: 'Dark | Netflix Official Site' }).query, 'Dark');
  assert.equal(parseShared({ text: "I'm watching Interstellar on JioHotstar!" }).query, 'Interstellar');
});

test('Helpers', () => {
  assert.ok(hasLink('see https://example.com/x'));
  assert.ok(!hasLink('just words'));
  assert.equal(normalizeTitle('Frieren: Beyond Journey’s End'), normalizeTitle("frieren beyond journeys end"));
});

test('"Watch on Crunchyroll" is not an episode name', () => {
  const p = parseShared({ title: 'Frieren: Beyond Journey’s End', text: 'Watch on Crunchyroll', url: 'https://www.crunchyroll.com/watch/GG5H5XQ7D/the-journeys-end' });
  assert.equal(p.query, 'Frieren: Beyond Journey’s End');
  assert.equal(p.episodeTitle, '');
  assert.equal(p.episodeSlug, 'the journeys end');
});
