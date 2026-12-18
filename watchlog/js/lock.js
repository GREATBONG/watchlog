// The app lock: asks for Windows Hello, a fingerprint or face before showing
// your list, and again after you've been away for a while.
//
// It's a curtain, not a safe: it stops someone using your unlocked PC or phone
// from looking through Watchlog. Each device has its own lock, kept on that
// device only. If the device's unlock stops working, the sync passphrase opens
// it instead, or Watchlog can be erased here and brought back from sync.

import { LOGO, icon } from './icons.js';
import { esc, toast } from './util.js';
import { eraseEverything } from './db.js';
import { closeSheet } from './sheet.js';
import { checkPassphrase, hasSyncKey } from './sync.js';
import { LockCancelled, createPasskey, lockAvailable, unlockName, verifyPasskey } from './passkey.js';

const KEY = 'watchlog:lock'; // { id, transports, after (minutes) }
const SEEN = 'watchlog:lockSeen'; // last moment this tab was open and unlocked

export const AFTER_CHOICES = [
  [0, 'As soon as I leave Watchlog'],
  [1, 'After 1 minute away'],
  [5, 'After 5 minutes away'],
  [15, 'After 15 minutes away'],
];

let locked = false;
let prompting = false; // our own passkey prompt is open
let autoAsked = false;
let hiddenAt = 0;
let viaPassphrase = false; // this session was unlocked with the sync passphrase
let dialog = null;
let waiters = [];
const listeners = new Set();

export function lockConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY));
    return c?.id ? c : null;
  } catch {
    return null;
  }
}

function saveConfig(c) {
  if (c) localStorage.setItem(KEY, JSON.stringify(c));
  else localStorage.removeItem(KEY);
  for (const fn of listeners) fn(c);
}

export const isLocked = () => locked;

/** Resolves once Watchlog is unlocked (right away if it isn't locked). */
export function whenUnlocked() {
  return locked ? new Promise((resolve) => waiters.push(resolve)) : Promise.resolve();
}

// Note when Watchlog was last open and unlocked on screen. Only while it's in
// view: a page replaced in the background (say, by a shared link after an hour
// away) mustn't count as "just seen".
function remember({ leaving = false } = {}) {
  if (!lockConfig() || locked) return;
  if (leaving || document.visibilityState === 'visible') sessionStorage.setItem(SEEN, String(Date.now()));
}

/** Call first thing at start-up: locks before anything of the list is drawn. */
export function initLock() {
  listeners.add(renderLockButton);
  renderLockButton();
  document.getElementById('lockBtn')?.addEventListener('click', () => lock());
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', () => remember());

  const c = lockConfig();
  if (!c) return;
  // A reload or a shared link within the "lock again" time doesn't ask again.
  const seen = Number(sessionStorage.getItem(SEEN)) || 0;
  const recent = c.after > 0 && seen && Date.now() - seen < c.after * 60_000;
  if (!recent) lock({ ask: true });
}

function renderLockButton() {
  const btn = document.getElementById('lockBtn');
  if (!btn) return;
  btn.innerHTML = icon('lock');
  btn.hidden = !lockConfig();
}

function onVisibility() {
  const c = lockConfig();
  if (!c || prompting) return;
  if (document.visibilityState === 'hidden') {
    if (locked) return;
    remember({ leaving: true }); // it was on screen until this moment
    hiddenAt = Date.now();
    if (c.after === 0) lock();
    else document.documentElement.classList.add('veiled');
    return;
  }
  document.documentElement.classList.remove('veiled');
  if (!locked && hiddenAt && Date.now() - hiddenAt >= c.after * 60_000) lock();
  hiddenAt = 0;
  if (locked) {
    autoAsked = false;
    askAutomatically();
  }
}

/** Lock now. With `ask`, also bring up the device's prompt straight away. */
export function lock({ ask = false } = {}) {
  if (!lockConfig()) return;
  if (!locked) {
    locked = true;
    autoAsked = false;
    document.documentElement.classList.add('locked');
    drawDialog();
    if (!dialog.open) dialog.showModal();
  }
  if (ask) askAutomatically();
}

// Ask once by itself when the lock appears or Watchlog comes back into view.
// Some browsers only allow the prompt after a tap; then the Unlock button does it.
function askAutomatically() {
  if (!locked || prompting || autoAsked || document.visibilityState !== 'visible') return;
  if (!document.hasFocus()) {
    window.addEventListener('focus', askAutomatically, { once: true });
    return;
  }
  autoAsked = true;
  unlock({ quiet: true });
}

async function unlock({ quiet = false } = {}) {
  const c = lockConfig();
  if (!locked) return;
  if (!c) {
    finishUnlock();
    return;
  }
  if (prompting) return;
  prompting = true;
  busy(true);
  say('');
  try {
    await verifyPasskey(c);
    finishUnlock();
  } catch (err) {
    if (!(err instanceof LockCancelled)) say(`Couldn't ask for ${unlockName()}: ${err.message || err}`);
    else if (!quiet) say('Not unlocked. Press Unlock to try again, or use another way in below.');
  } finally {
    prompting = false;
    busy(false);
  }
}

function finishUnlock(how = 'device') {
  locked = false;
  viaPassphrase = how === 'passphrase';
  document.documentElement.classList.remove('locked', 'veiled');
  if (dialog?.open) dialog.close();
  remember();
  const resolve = waiters;
  waiters = [];
  for (const fn of resolve) fn();
}

// ---- The lock screen ----------------------------------------------------------

function drawDialog() {
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.className = 'lock';
    dialog.setAttribute('aria-labelledby', 'lockTitle');
    dialog.addEventListener('cancel', (e) => e.preventDefault()); // Esc doesn't unlock
    dialog.addEventListener('close', () => {
      if (locked) setTimeout(() => { if (locked && !dialog.open) dialog.showModal(); });
    });
    dialog.addEventListener('click', onLockClick);
    dialog.addEventListener('submit', onLockSubmit);
    document.body.append(dialog);
  }
  const name = unlockName();
  dialog.innerHTML = `<div class="lock-card">
    ${LOGO}
    <h1 class="lock-title" id="lockTitle">Watchlog is locked</h1>
    <p class="lock-sub">Use ${esc(name)} to open your list.</p>
    <button type="button" class="btn primary wide lock-go" data-lock="unlock">${icon('lock')} Unlock</button>
    <p class="lock-msg" data-lock-msg role="status" hidden></p>
    <form class="lock-pass stack" data-lock-pass hidden>
      <label class="fld"><span>Your sync passphrase</span><input name="pass" type="password" required autocomplete="current-password"></label>
      <button class="btn wide">Unlock with passphrase</button>
    </form>
    <div class="lock-help" data-lock-help hidden>
      <p>If this device's unlock was reset or the passkey was deleted, Watchlog can't be opened here any more. You can erase Watchlog on this device and start again, then link it to sync to get your list back (or restore a backup file).</p>
      <button type="button" class="btn ghost danger wide" data-lock="erase">${icon('trash')} Erase Watchlog on this device</button>
    </div>
    <div class="lock-links">
      <button type="button" data-lock="pass" hidden>Use my sync passphrase</button>
      <button type="button" data-lock="help">Can't unlock?</button>
    </div>
  </div>`;
  hasSyncKey().then((yes) => {
    const link = dialog.querySelector('[data-lock="pass"]');
    if (yes && link) link.hidden = false;
  }).catch(() => {});
}

function say(text) {
  const el = dialog?.querySelector('[data-lock-msg]');
  if (!el) return;
  el.textContent = text;
  el.hidden = !text;
}

function busy(on) {
  const btn = dialog?.querySelector('[data-lock="unlock"]');
  if (btn) btn.disabled = on;
}

async function onLockClick(e) {
  const act = e.target.closest('[data-lock]')?.dataset.lock;
  if (act === 'unlock') {
    unlock();
  } else if (act === 'pass') {
    const form = dialog.querySelector('[data-lock-pass]');
    form.hidden = false;
    e.target.closest('button').hidden = true;
    form.elements.pass.focus();
  } else if (act === 'help') {
    const help = dialog.querySelector('[data-lock-help]');
    help.hidden = !help.hidden;
  } else if (act === 'erase') {
    const sure = confirm("Erase Watchlog on this device?\n\nThis deletes your list, posters, sync settings and the lock from this device. Your other devices and the locked copy on GitHub aren't touched.");
    if (!sure) return;
    await eraseEverything();
    location.reload();
  }
}

async function onLockSubmit(e) {
  e.preventDefault();
  const form = e.target.closest('[data-lock-pass]');
  if (!form) return;
  const input = form.elements.pass;
  const btn = form.querySelector('button');
  btn.disabled = true;
  btn.textContent = 'Checking…';
  say('');
  try {
    if (await checkPassphrase(input.value)) {
      finishUnlock('passphrase');
      toast("Unlocked with your passphrase. If the device's unlock stopped working here, turn the lock off and on again in Settings.", { ms: 9000 });
    } else {
      say("That isn't the passphrase this device syncs with.");
      input.select();
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Unlock with passphrase';
  }
}

// ---- Settings -------------------------------------------------------------------

/** Fill the "App lock" box in Settings. */
export async function drawLockSettings(box) {
  if (!box) return;
  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', onSettingsClick);
    box.addEventListener('change', onSettingsChange);
  }
  const c = lockConfig();
  const name = esc(unlockName());
  const available = c ? true : await lockAvailable();
  const synced = await hasSyncKey().catch(() => false);
  if (!box.isConnected) return;

  if (!available) {
    const why = window.isSecureContext && window.PublicKeyCredential
      ? "This device has no fingerprint, face, Windows Hello or screen lock that the browser can use, so the lock isn't available here."
      : "This browser can't use your device's unlock, so the lock isn't available here.";
    box.innerHTML = `<h3>${icon('lock')} App lock</h3><p class="muted">${why}</p>`;
    return;
  }

  if (!c) {
    box.innerHTML = `<h3>${icon('lock')} App lock</h3>
      <p>Ask for ${name} whenever Watchlog opens, so someone using your unlocked device can't look through your list.</p>
      <div class="actions"><button type="button" class="btn primary" data-lock-act="on">${icon('lock')} Turn on the lock</button></div>
      <p class="note">${icon('shield')}<span>Your fingerprint or face never leaves the device: Watchlog only hears yes or no. Each device sets up its own lock.${synced ? '' : " Turn on sync or download a backup first: if this device's unlock is ever reset, erasing Watchlog here would be the only way back in."}</span></p>`;
    return;
  }

  const options = AFTER_CHOICES.map(([v, label]) => `<option value="${v}"${v === c.after ? ' selected' : ''}>${label}</option>`).join('');
  box.innerHTML = `<h3>${icon('lock')} App lock is on</h3>
    <p>Watchlog asks for ${name} when it opens.${synced ? ' Your sync passphrase also opens it, in case the device\'s unlock ever stops working.' : ''}</p>
    <label class="fld"><span>Lock again</span><select data-lock-after>${options}</select></label>
    <div class="actions">
      <button type="button" class="btn" data-lock-act="now">${icon('lock')} Lock now</button>
      <button type="button" class="btn ghost danger" data-lock-act="off">Turn off the lock</button>
    </div>`;
}

async function onSettingsClick(e) {
  const act = e.target.closest('[data-lock-act]')?.dataset.lockAct;
  if (!act || prompting) return;
  const box = e.currentTarget;
  if (act === 'now') {
    await closeSheet();
    lock();
    return;
  }
  if (act === 'on') {
    prompting = true;
    try {
      const made = await createPasskey();
      saveConfig({ ...made, after: 1 });
      remember();
      toast(`Lock is on. Watchlog will ask for ${unlockName()} when it opens.`);
    } catch (err) {
      toast(err instanceof LockCancelled ? 'Cancelled. The lock is still off.' : `Couldn't turn on the lock: ${err.message || err}`);
    } finally {
      prompting = false;
    }
  } else if (act === 'off') {
    // Check it's you first, so someone borrowing the open app can't switch it off.
    // Not when the passphrase got you in: the device's unlock may be what's broken.
    if (!viaPassphrase) {
      prompting = true;
      try {
        await verifyPasskey(lockConfig());
      } catch (err) {
        toast(err instanceof LockCancelled ? 'The lock is still on.' : `Couldn't check it's you: ${err.message || err}`);
        return;
      } finally {
        prompting = false;
      }
    }
    saveConfig(null);
    viaPassphrase = false;
    sessionStorage.removeItem(SEEN);
    toast('The lock is off on this device.');
  }
  drawLockSettings(box);
}

function onSettingsChange(e) {
  const select = e.target.closest('[data-lock-after]');
  const c = lockConfig();
  if (!select || !c) return;
  saveConfig({ ...c, after: Number(select.value) });
}
