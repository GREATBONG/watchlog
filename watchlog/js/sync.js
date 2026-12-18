// Keeps this device's list and the locked copy on GitHub in step.
//
// A sync: download the locked copy, unlock it, merge it with this device's
// list (newest edit of each title wins), save any changes here, and upload a
// freshly locked copy if anything new came from this device.

import { kv } from './db.js';
import { GitHubStore } from './github.js';
import {
  KDF_ROUNDS, WrongPassphraseError, deriveKey, fromBase64, lockList, makeSetupCode,
  newSalt, parseVault, randomBytes, readSetupCode, toBase64, unlockList, vaultSalt,
} from './vault.js';
import { mergeEntries, sameEntries } from './merge.js';

const state = { status: 'off', lastSync: 0, error: '' };
const listeners = new Set();
let config = null; // { owner, repo, token, path, salt, rounds, key }
let hooks = null; // { getAll(), applyRemote(entries) }
let running = null;
let again = false;
let pending = false;
let timer = null;

export function syncState() {
  return { ...state, configured: Boolean(config), repo: config ? `${config.owner}/${config.repo}` : '' };
}

export function onSyncChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setState(patch) {
  Object.assign(state, patch);
  const snapshot = syncState();
  for (const fn of listeners) fn(snapshot);
}

export async function initSync(h) {
  hooks = h;
  config = (await kv.get('sync')) || null;
  state.lastSync = (await kv.get('lastSync')) || 0;
  setState({ status: config ? 'idle' : 'off' });
  if (config) syncNow();
}

async function saveConfig(c) {
  config = c;
  await kv.set('sync', c);
}

/** First device: connect to a repository (creates the locked file if missing). */
export async function connectFirstDevice({ owner, repo, token, passphrase }) {
  const gh = new GitHubStore({ owner, repo, token });
  const { isPrivate } = await gh.checkRepo();
  if (!isPrivate) {
    throw new Error('That repository is public. Make it private on GitHub first (repository Settings → General → Danger Zone → Change visibility).');
  }
  const remote = await gh.read();
  const vault = remote ? parseVault(remote.text) : null;
  const salt = vault ? vaultSalt(vault) : newSalt();
  const rounds = vault ? vault.kdf.rounds : KDF_ROUNDS;
  const key = await deriveKey(passphrase, salt, rounds);
  if (vault) {
    try {
      await unlockList(key, vault);
    } catch (e) {
      if (e instanceof WrongPassphraseError) {
        throw new Error('This repository already holds a Watchlog list locked with a different passphrase. Type that passphrase, or use a new repository.');
      }
      throw e;
    }
  }
  await saveConfig({ owner: gh.owner, repo: gh.repo, token: gh.token, path: gh.path, salt: toBase64(salt), rounds, key });
  return syncNow();
}

/** Does this device keep a sync key (so the passphrase can open the app lock)? */
export async function hasSyncKey() {
  return Boolean((config || (await kv.get('sync')))?.key);
}

/**
 * Check a passphrase against this device's sync key, without going online:
 * seal a random value with the saved key and see if the typed one opens it.
 */
export async function checkPassphrase(passphrase) {
  const c = config || (await kv.get('sync'));
  if (!c?.key || !passphrase) return false;
  const typed = await deriveKey(passphrase, fromBase64(c.salt), c.rounds);
  const iv = randomBytes(12);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, c.key, randomBytes(16));
  try {
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, typed, sealed);
    return true;
  } catch {
    return false;
  }
}

/** Another device: connect using a setup code plus the passphrase. */
export async function connectWithCode(code, passphrase) {
  const { details, key, salt } = await readSetupCode(code, passphrase);
  const gh = new GitHubStore({ owner: details.o, repo: details.r, token: details.t, path: details.p });
  await gh.checkRepo();
  await saveConfig({ owner: gh.owner, repo: gh.repo, token: gh.token, path: gh.path, salt: toBase64(salt), rounds: KDF_ROUNDS, key });
  return syncNow();
}

/** Used when the list was re-locked with another passphrase elsewhere. */
export async function unlockWith(passphrase) {
  const gh = new GitHubStore(config);
  const remote = await gh.read();
  if (!remote) throw new Error('There is no synced list in the repository yet.');
  const vault = parseVault(remote.text);
  const key = await deriveKey(passphrase, vaultSalt(vault), vault.kdf.rounds);
  await unlockList(key, vault);
  await saveConfig({ ...config, salt: vault.kdf.salt, rounds: vault.kdf.rounds, key });
  return syncNow();
}

export function setupCode() {
  return makeSetupCode(config.key, fromBase64(config.salt), { o: config.owner, r: config.repo, t: config.token, p: config.path });
}

export async function replaceToken(token) {
  const gh = new GitHubStore({ ...config, token });
  await gh.checkRepo();
  await saveConfig({ ...config, token: gh.token });
  return syncNow();
}

export async function disconnect() {
  clearTimeout(timer);
  config = null;
  pending = false;
  await kv.del('sync');
  setState({ status: 'off', error: '' });
}

export const hasPendingChanges = () => pending;

/** Sync a little later, so several quick edits go up together. */
export function scheduleSync(delay = 8000) {
  if (!config) return;
  pending = true;
  clearTimeout(timer);
  timer = setTimeout(syncNow, delay);
}

export function syncNow() {
  if (!config) return Promise.resolve();
  clearTimeout(timer);
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await syncOnce();
      } while (again && config);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function syncOnce() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setState({ status: 'offline', error: '' });
    return;
  }
  setState({ status: 'syncing', error: '' });
  const gh = new GitHubStore(config);
  try {
    for (let attempt = 0; ; attempt++) {
      const remote = await gh.read();
      let remoteEntries = [];
      if (remote) {
        const vault = parseVault(remote.text);
        if (vault.kdf.salt !== config.salt) throw new WrongPassphraseError();
        remoteEntries = (await unlockList(config.key, vault)).entries || [];
      }
      const merged = mergeEntries(hooks.getAll(), remoteEntries);
      await hooks.applyRemote(merged);
      if (remote && sameEntries(merged, remoteEntries)) break; // nothing new to upload
      const locked = await lockList(config.key, fromBase64(config.salt), config.rounds, { entries: merged, savedAt: Date.now() });
      try {
        await gh.write(JSON.stringify(locked), remote?.sha);
        break;
      } catch (e) {
        // Another device saved in between: fetch its copy and merge again.
        if ((e.status === 409 || e.status === 422) && attempt < 3) continue;
        throw e;
      }
    }
    pending = false;
    const now = Date.now();
    await kv.set('lastSync', now);
    setState({ status: 'ok', lastSync: now, error: '' });
  } catch (e) {
    if (e instanceof WrongPassphraseError) {
      setState({ status: 'locked', error: 'Your synced list is locked with a different passphrase now. Type it to keep syncing.' });
    } else if (e.status === 0) {
      setState({ status: 'offline', error: '' });
    } else {
      setState({ status: 'error', error: e.message || String(e) });
    }
  }
}
