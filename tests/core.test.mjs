// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeEntries, pickNewer, sameEntries, stableStringify } from '../watchlog/js/merge.js';
import {
  WrongPassphraseError, deriveKey, lockList, makeSetupCode, newSalt, parseVault,
  readSetupCode, unlockList, vaultSalt, KDF_ROUNDS,
} from '../watchlog/js/vault.js';

test('newest edit of a title wins', () => {
  const old = { id: 'a', title: 'Old', updatedAt: 1 };
  const fresh = { id: 'a', title: 'New', updatedAt: 2 };
  assert.equal(pickNewer(old, fresh), fresh);
  assert.equal(pickNewer(fresh, old), fresh);
});

test('ties are broken the same way on both devices', () => {
  const a = { id: 'x', title: 'A', updatedAt: 5 };
  const b = { id: 'x', title: 'B', updatedAt: 5 };
  assert.equal(pickNewer(a, b), pickNewer(b, a));
});

test('merge keeps titles from both sides and lets removals win when newer', () => {
  const local = [
    { id: '1', title: 'Only here', updatedAt: 10 },
    { id: '2', title: 'Edited here later', updatedAt: 30 },
    { id: '3', deleted: true, updatedAt: 50 },
  ];
  const remote = [
    { id: '2', title: 'Edited there first', updatedAt: 20 },
    { id: '3', title: 'Removed here afterwards', updatedAt: 40 },
    { id: '4', title: 'Only there', updatedAt: 15 },
  ];
  const merged = mergeEntries(local, remote);
  const byId = Object.fromEntries(merged.map((e) => [e.id, e]));
  assert.equal(merged.length, 4);
  assert.equal(byId['1'].title, 'Only here');
  assert.equal(byId['2'].title, 'Edited here later');
  assert.equal(byId['3'].deleted, true);
  assert.equal(byId['4'].title, 'Only there');
});

test('sameEntries ignores order and key order', () => {
  const a = [{ id: '1', b: 2, a: 1, updatedAt: 1 }, { id: '2', updatedAt: 2 }];
  const b = [{ updatedAt: 2, id: '2' }, { a: 1, updatedAt: 1, b: 2, id: '1' }];
  assert.ok(sameEntries(a, b));
  assert.ok(!sameEntries(a, [b[0]]));
  assert.equal(stableStringify({ b: 1, a: undefined, c: [1, { z: 1, y: 2 }] }), '{"b":1,"c":[1,{"y":2,"z":1}]}');
});

test('a locked list opens with the right passphrase and reveals nothing in plain text', async () => {
  const salt = newSalt();
  const key = await deriveKey('correct horse battery staple', salt);
  const payload = { entries: [{ id: '1', title: 'Frieren: Beyond Journey’s End', notes: 'secret thoughts' }] };
  const vault = await lockList(key, salt, KDF_ROUNDS, payload);
  const text = JSON.stringify(vault);
  assert.ok(!text.includes('Frieren'));
  assert.ok(!text.includes('secret'));

  const parsed = parseVault(text);
  const again = await deriveKey('correct horse battery staple', vaultSalt(parsed), parsed.kdf.rounds);
  assert.deepEqual(await unlockList(again, parsed), payload);
});

test('a wrong passphrase is refused', async () => {
  const salt = newSalt();
  const vault = await lockList(await deriveKey('right one', salt), salt, KDF_ROUNDS, { entries: [] });
  const wrong = await deriveKey('wrong one', salt);
  await assert.rejects(unlockList(wrong, vault), WrongPassphraseError);
});

test('a setup code carries the GitHub details and only opens with the passphrase', async () => {
  const salt = newSalt();
  const key = await deriveKey('my long passphrase', salt);
  const details = { o: 'someone', r: 'watchlog-data', t: 'github_pat_example', p: 'watchlog.vault.json' };
  const code = await makeSetupCode(key, salt, details);
  assert.match(code, /^WL1-[A-Za-z0-9_-]+$/);
  assert.ok(!code.includes('github_pat'));

  const opened = await readSetupCode(code, 'my long passphrase');
  assert.deepEqual(opened.details, details);
  // The key from the code is the same key that unlocks the list.
  const vault = await lockList(key, salt, KDF_ROUNDS, { entries: [{ id: 'z' }] });
  assert.deepEqual(await unlockList(opened.key, vault), { entries: [{ id: 'z' }] });

  await assert.rejects(readSetupCode(code, 'not it'), WrongPassphraseError);
  await assert.rejects(readSetupCode('hello', 'x'), /does not look like/);
});
