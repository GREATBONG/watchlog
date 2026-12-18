import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, readNetflixHistory, splitNetflixTitle } from '../watchlog/js/netflix.js';

test('CSV: quotes, doubled quotes, commas and CRLF', () => {
  const rows = parseCSV('﻿Title,Date\r\n"Say ""Hi"", Again: Season 1: One","1/2/24"\r\n"Plain",3/4/24\r\n');
  assert.deepEqual(rows, [['Title', 'Date'], ['Say "Hi", Again: Season 1: One', '1/2/24'], ['Plain', '3/4/24']]);
});

test('Splitting Netflix titles into show, season and episode', () => {
  assert.deepEqual(splitNetflixTitle('Dark: Season 2: Lost and Found'), { show: 'Dark', season: 2, episodeTitle: 'Lost and Found' });
  assert.deepEqual(splitNetflixTitle('Magi: Adventure of Sinbad: Season 1: The First Sea'), { show: 'Magi: Adventure of Sinbad', season: 1, episodeTitle: 'The First Sea' });
  assert.deepEqual(splitNetflixTitle('Stranger Things: Stranger Things 4: Chapter One: The Hellfire Club'), { show: 'Stranger Things', season: 4, episodeTitle: 'Chapter One: The Hellfire Club' });
  assert.deepEqual(splitNetflixTitle("The Queen's Gambit: Limited Series: Openings"), { show: "The Queen's Gambit", season: 1, episodeTitle: 'Openings' });
  assert.deepEqual(splitNetflixTitle('Money Heist: Part 3: We Need Ammunition'), { show: 'Money Heist', season: 3, episodeTitle: 'We Need Ammunition' });
  assert.equal(splitNetflixTitle('Mission: Impossible'), null);
  assert.equal(splitNetflixTitle('Interstellar'), null);
});

const SIMPLE = `Title,Date
"Dark: Season 2: Lost and Found","5/3/24"
"Dark: Season 2: Ghosts","4/3/24"
"Inception","2/3/24"
"Dark: Season 1: Secrets","25/2/24"
"Love, Death & Robots: Three Robots","20/2/24"
"Love, Death & Robots: Sonnie's Edge","19/2/24"
"Mission: Impossible","1/2/24"
"Dark: Season 1: Secrets","1/1/24"
`;

test('Simple history file: grouping, order, kinds and dates', () => {
  const { items, rows } = readNetflixHistory(SIMPLE);
  assert.equal(rows, 8);
  assert.deepEqual(items.map((i) => [i.title, i.kind]), [
    ['Dark', 'show'],
    ['Inception', 'movie'],
    ['Love, Death & Robots', 'show'],
    ['Mission: Impossible', 'unknown'],
  ]);
  const dark = items[0];
  assert.equal(dark.plays, 4);
  assert.deepEqual(dark.episodesBySeason, { 1: 1, 2: 2 });
  assert.deepEqual(dark.last, { season: 2, episodeTitle: 'Lost and Found', bookmark: 0 });
  // 25/2/24 proves day-first dates for the whole file.
  assert.equal(dark.lastDate, '2024-03-05');
  assert.equal(dark.firstDate, '2024-01-01');
  assert.equal(items[2].episodesBySeason[1], 2);
});

test('Ambiguous dates are read so the file stays newest-first', () => {
  const us = 'Title,Date\n"A: Season 1: Two","3/5/24"\n"A: Season 1: One","3/4/24"\n"B","2/28/24"\n';
  assert.equal(readNetflixHistory(us).items[0].lastDate, '2024-03-05');
  const mixed = 'Title,Date\n"A: Season 1: Two","5/3/24"\n"A: Season 1: One","4/3/24"\n"B","3/3/24"\n';
  assert.equal(readNetflixHistory(mixed).items[0].lastDate, '2024-03-05');
});

const FULL = `Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country
Me,2024-03-05 20:00:00,00:20:10,,Dark: Season 2: Lost and Found,,Chrome PC,00:20:10,00:20:10,IN (India)
Me,2024-03-05 19:58:00,00:01:30,,Dark: Season 2: Trailer,TRAILER,Chrome PC,00:01:30,00:01:30,IN (India)
Me,2024-03-04 21:00:00,00:52:00,,Dark: Season 2: Ghosts,,Chrome PC,00:52:00,00:52:00,IN (India)
Sis,2024-03-06 21:00:00,01:00:00,,Inception,,TV,01:00:00,01:00:00,IN (India)
Me,2024-03-01 21:00:00,00:00:40,Autoplayed,Inception,,TV,00:00:40,00:00:40,IN (India)
`;

test('Full data export: profiles, trailers, short plays and bookmarks', () => {
  const ask = readNetflixHistory(FULL);
  assert.equal(ask.needsProfile, true);
  assert.deepEqual(ask.profiles, ['Me', 'Sis']);

  const mine = readNetflixHistory(FULL, { profile: 'Me' });
  assert.deepEqual(mine.items.map((i) => i.title), ['Dark']);
  assert.equal(mine.items[0].plays, 2);
  assert.equal(mine.items[0].last.bookmark, 20 * 60 + 10);
  assert.equal(mine.items[0].lastDate, '2024-03-05');
});

test('Rejects files that are not Netflix history', () => {
  assert.throws(() => readNetflixHistory('name,age\nA,3\n'));
});
