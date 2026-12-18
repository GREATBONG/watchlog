import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAnswer, fromB64url, toB64url } from '../watchlog/js/passkey.js';

const te = new TextEncoder();
const ORIGIN = 'https://example.github.io';
const RP = 'example.github.io';

async function answer({ type = 'webauthn.get', challenge, origin = ORIGIN, rpId = RP, flags = 0x05, short = false } = {}) {
  const clientDataJSON = te.encode(JSON.stringify({ type, challenge: toB64url(challenge), origin }));
  const auth = new Uint8Array(37);
  auth.set(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(rpId))));
  auth[32] = flags;
  return { clientDataJSON, authenticatorData: short ? auth.slice(0, 33) : auth };
}

const ask = (challenge, type = 'webauthn.get') => ({ type, challenge, origin: ORIGIN, rpId: RP });

test('base64url round trip', () => {
  for (const len of [0, 1, 2, 3, 16, 31, 32, 33]) {
    const bytes = crypto.getRandomValues(new Uint8Array(len));
    const text = toB64url(bytes);
    assert.doesNotMatch(text, /[+/=]/);
    assert.deepEqual(fromB64url(text), bytes);
  }
});

test('a real answer to our question is accepted', async () => {
  const c = crypto.getRandomValues(new Uint8Array(32));
  assert.equal(await checkAnswer(await answer({ challenge: c }), ask(c)), true);
});

test('answers that must be refused', async () => {
  const c = crypto.getRandomValues(new Uint8Array(32));
  const other = crypto.getRandomValues(new Uint8Array(32));
  assert.equal(await checkAnswer(await answer({ challenge: other }), ask(c)), false, 'old or different question');
  assert.equal(await checkAnswer(await answer({ challenge: c, origin: 'https://evil.example' }), ask(c)), false, 'another site');
  assert.equal(await checkAnswer(await answer({ challenge: c, rpId: 'evil.example' }), ask(c)), false, 'passkey of another site');
  assert.equal(await checkAnswer(await answer({ challenge: c, flags: 0x01 }), ask(c)), false, 'tapped but not checked');
  assert.equal(await checkAnswer(await answer({ challenge: c, flags: 0x04 }), ask(c)), false, 'no presence');
  assert.equal(await checkAnswer(await answer({ challenge: c, type: 'webauthn.create' }), ask(c)), false, 'wrong kind');
  assert.equal(await checkAnswer(await answer({ challenge: c, short: true }), ask(c)), false, 'cut short');
  assert.equal(await checkAnswer({ clientDataJSON: te.encode('not json'), authenticatorData: null }, ask(c)), false, 'garbage');
  const { clientDataJSON } = await answer({ challenge: c });
  assert.equal(await checkAnswer({ clientDataJSON, authenticatorData: undefined }, ask(c)), false, 'unlock needs the device data');
});

test('creating a passkey on an older browser without device data still checks the rest', async () => {
  const c = crypto.getRandomValues(new Uint8Array(32));
  const { clientDataJSON } = await answer({ challenge: c, type: 'webauthn.create' });
  assert.equal(await checkAnswer({ clientDataJSON }, ask(c, 'webauthn.create')), true);
});
