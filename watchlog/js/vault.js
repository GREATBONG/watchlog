// Locking and unlocking the synced list.
//
// The list is compressed, then encrypted with AES-256-GCM. The key is made
// from your passphrase with PBKDF2-SHA-256 (600,000 rounds) and a random salt.
// Only the locked result ever leaves the device; the passphrase itself is
// never stored or sent anywhere. Each device keeps the derived key in its own
// storage as a non-exportable key, so you type the passphrase once per device.

const te = new TextEncoder();
const td = new TextDecoder();

export const KDF_ROUNDS = 600_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const VAULT_AAD = te.encode('watchlog/vault/v1');
const CODE_AAD = te.encode('watchlog/setup-code/v1');

export class WrongPassphraseError extends Error {
  constructor() {
    super('That passphrase does not unlock this list.');
    this.name = 'WrongPassphraseError';
  }
}

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(str) {
  const s = atob(String(str).replace(/\s+/g, ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const toB64url = (bytes) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromB64url(str) {
  let s = str.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return fromBase64(s);
}

export const utf8ToBase64 = (text) => toBase64(te.encode(text));
export const base64ToUtf8 = (b64) => td.decode(fromBase64(b64));

export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
export const newSalt = () => randomBytes(SALT_BYTES);

export async function deriveKey(passphrase, salt, rounds = KDF_ROUNDS) {
  const material = await crypto.subtle.importKey('raw', te.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function pipe(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Lock a payload into a vault object (safe to store anywhere). */
export async function lockList(key, salt, rounds, payload) {
  let bytes = te.encode(JSON.stringify(payload));
  let z = null;
  if (typeof CompressionStream !== 'undefined') {
    bytes = await pipe(bytes, new CompressionStream('gzip'));
    z = 'gzip';
  }
  const iv = randomBytes(IV_BYTES);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: VAULT_AAD }, key, bytes));
  return {
    app: 'watchlog',
    format: 1,
    kdf: { alg: 'PBKDF2-SHA256', rounds, salt: toBase64(salt) },
    cipher: 'AES-256-GCM',
    iv: toBase64(iv),
    z,
    data: toBase64(sealed),
  };
}

export function parseVault(text) {
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error('The synced file is damaged or is not a Watchlog file.');
  }
  if (v?.app !== 'watchlog' || v.format !== 1) throw new Error('The synced file is not a Watchlog file this version understands.');
  return v;
}

export const vaultSalt = (vault) => fromBase64(vault.kdf.salt);

/** Unlock a vault object. Throws WrongPassphraseError if the key does not fit. */
export async function unlockList(key, vault) {
  let bytes;
  try {
    bytes = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(vault.iv), additionalData: VAULT_AAD },
      key,
      fromBase64(vault.data),
    ));
  } catch {
    throw new WrongPassphraseError();
  }
  if (vault.z === 'gzip') bytes = await pipe(bytes, new DecompressionStream('gzip'));
  return JSON.parse(td.decode(bytes));
}

// A setup code carries the GitHub details to another device. It is locked
// with the same key as the list, so it is useless without your passphrase.
export async function makeSetupCode(key, salt, details) {
  const iv = randomBytes(IV_BYTES);
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: CODE_AAD },
    key,
    te.encode(JSON.stringify(details)),
  ));
  const out = new Uint8Array(salt.length + iv.length + sealed.length);
  out.set(salt, 0);
  out.set(iv, salt.length);
  out.set(sealed, salt.length + iv.length);
  return `WL1-${toB64url(out)}`;
}

export async function readSetupCode(code, passphrase) {
  const m = /^WL1-([A-Za-z0-9_-]+)$/.exec(String(code).replace(/\s+/g, ''));
  if (!m) throw new Error('That does not look like a Watchlog setup code. It should start with WL1-');
  const raw = fromB64url(m[1]);
  if (raw.length < SALT_BYTES + IV_BYTES + 17) throw new Error('That setup code is incomplete. Copy the whole code and try again.');
  const salt = raw.slice(0, SALT_BYTES);
  const iv = raw.slice(SALT_BYTES, SALT_BYTES + IV_BYTES);
  const key = await deriveKey(passphrase, salt);
  let details;
  try {
    details = JSON.parse(td.decode(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: CODE_AAD },
      key,
      raw.slice(SALT_BYTES + IV_BYTES),
    )));
  } catch {
    throw new WrongPassphraseError();
  }
  return { details, key, salt };
}
