// Settings: sync setup, linking devices, backups, privacy and this device.

import { openSheet } from './sheet.js';
import { icon } from './icons.js';
import { APP_VERSION, downloadFile, esc, timeAgo, toast, todayISO } from './util.js';
import { store } from './store.js';
import { eraseEverything } from './db.js';
import { KINDS } from './model.js';
import {
  connectFirstDevice, connectWithCode, disconnect, onSyncChange, replaceToken, scheduleSync,
  setupCode, syncNow, syncState, unlockWith,
} from './sync.js';
import { canInstall, isAppleMobile, isInstalled, onInstallChange, promptInstall } from './install.js';
import { openNetflixImport } from './importer.js';
import { drawLockSettings } from './lock.js';

let view = 'main';
let root = null;
let busy = false;
const cleanups = [];

export function openSettings(start = 'main') {
  view = start;
  busy = false;
  openSheet({
    render(d) {
      root = d;
      draw();
    },
    close() {
      while (cleanups.length) cleanups.pop()();
      root = null;
    },
    click: onClick,
    submit: onSubmit,
    change: onChange,
  });
  cleanups.push(onSyncChange(() => {
    if (root && view === 'main' && !busy) drawSync();
  }));
  cleanups.push(onInstallChange(() => {
    if (root && view === 'main') drawDevice();
  }));
}

function setView(v) {
  view = v;
  draw();
  root.scrollTop = 0;
  if (v === 'share') makeCode();
  root.querySelector('form input, form textarea')?.focus();
}

const bar = (title, back) => `<div class="sheet-bar">
  ${back ? `<button type="button" class="icon-btn" data-view="main" aria-label="Back">${icon('back')}</button>` : ''}
  <h2>${title}</h2>
  <button type="button" class="icon-btn" data-close aria-label="Close">${icon('close')}</button>
</div>`;

const errSlot = '<p class="err" data-err role="alert" hidden></p>';

function draw() {
  const html = {
    main: mainHTML,
    first: firstHTML,
    code: codeHTML,
    share: shareHTML,
  }[view]();
  root.innerHTML = `<div class="sheet-inner settings">${html}</div>`;
  if (view === 'main') {
    drawSync();
    drawLockSettings(root.querySelector('[data-lock]'));
    drawDevice();
  }
}

// ---- Main page --------------------------------------------------------------

function mainHTML() {
  return `${bar('Settings')}
    <section class="set-section" data-sync></section>

    <section class="set-section" data-lock></section>

    <section class="set-section">
      <h3>${icon('download')} Backup</h3>
      <p>Save your whole list as a file, or bring one back. The backup file is <b>not</b> locked, so keep it somewhere private.</p>
      <div class="actions">
        <button type="button" class="btn" data-act="export">${icon('download')} Download backup</button>
        <label class="btn">${icon('upload')} Restore from file<input type="file" accept=".json,application/json" data-import hidden></label>
      </div>
    </section>

    <section class="set-section">
      <h3>${icon('film')} Bring in your Netflix history</h3>
      <p>Add everything you've watched on Netflix in one go, with the season and episode you reached. The file is read on this device and never uploaded.</p>
      <ol class="steps small">
        <li>On <b>netflix.com</b>, open <b>Account → Profiles</b>, choose your profile, then <b>Viewing activity</b>.</li>
        <li>At the bottom of that page, choose <b>Download all</b>.</li>
        <li>Pick the downloaded file here.</li>
      </ol>
      <div class="actions">
        <label class="btn">${icon('upload')} Choose Netflix file<input type="file" accept=".csv,text/csv" data-netflix hidden></label>
      </div>
    </section>

    <section class="set-section">
      <h3>${icon('shield')} Privacy</h3>
      <ul class="privacy">
        <li>Your list lives on your devices. There is no Watchlog account, no ads, no analytics and no tracking.</li>
        <li>Sync uploads only a locked copy, to <b>your own</b> private GitHub repository. It is locked with your passphrase on this device first, so GitHub cannot read it.</li>
        <li>Searching sends only the words you type to AniList, TVmaze or Wikipedia. A shared or pasted link sends only the title's ID to Wikidata. They see your internet address, never your list. Turn on a VPN if you want to hide your address too.</li>
        <li>Posters and episode names are downloaded once and kept on this device.</li>
        <li>The app is blocked from connecting to any other website.</li>
      </ul>
    </section>

    <section class="set-section" data-device></section>
    <p class="version">Watchlog ${APP_VERSION}</p>`;
}

function drawSync() {
  const box = root?.querySelector('[data-sync]');
  if (!box) return;
  const s = syncState();
  if (!s.configured) {
    box.innerHTML = `<h3>${icon('cloud')} Sync your PC and phone</h3>
      <p>Keep the same list on all your devices. Before anything is uploaded, your list is locked with a passphrase on this device, so GitHub only ever stores scrambled data that nobody else can read.</p>
      <div class="actions">
        <button type="button" class="btn primary" data-view="first">Set up on my first device</button>
        <button type="button" class="btn" data-view="code">${icon('link')} Link with a setup code</button>
      </div>`;
    return;
  }
  const [tone, ic, text] = {
    ok: ['good', 'cloudCheck', `Synced ${timeAgo(s.lastSync)}`],
    idle: ['', 'cloud', s.lastSync ? `Last synced ${timeAgo(s.lastSync)}` : 'Ready to sync'],
    syncing: ['', 'sync', 'Syncing…'],
    offline: ['warn', 'cloudOff', "You're offline. Changes will sync when you're back online."],
    error: ['bad', 'cloudAlert', s.error],
    locked: ['warn', 'lock', s.error],
  }[s.status] || ['', 'cloud', ''];
  box.innerHTML = `<h3>${icon('cloud')} Sync</h3>
    <p class="status-line ${tone}">${icon(ic, s.status === 'syncing' ? 'spin' : '')}<span>${esc(text)}</span></p>
    <p class="muted small">Locked copy kept in <b>${esc(s.repo)}</b> (private).</p>
    ${s.status === 'locked' ? `<form class="stack" data-form="unlock">
        <label class="fld"><span>Passphrase</span><input type="password" name="pass" required autocomplete="current-password"></label>
        ${errSlot}
        <button class="btn primary">Unlock</button>
      </form>` : ''}
    <div class="actions">
      <button type="button" class="btn" data-act="sync-now"${s.status === 'syncing' ? ' disabled' : ''}>${icon('sync')} Sync now</button>
      <button type="button" class="btn" data-view="share">${icon('phone')} Link another device</button>
    </div>
    <details class="fold inner">
      <summary>More sync options</summary>
      <form class="stack" data-form="token">
        <label class="fld"><span>New access token (when the old one expires)</span><input type="password" name="token" required autocomplete="off" placeholder="github_pat_…"></label>
        ${errSlot}
        <button class="btn">Replace token</button>
      </form>
      <button type="button" class="btn ghost danger" data-act="disconnect">Stop syncing on this device</button>
    </details>`;
}

async function drawDevice() {
  const box = root?.querySelector('[data-device]');
  if (!box) return;
  let installHTML = '';
  if (!isInstalled()) {
    if (canInstall()) installHTML = `<button type="button" class="btn primary" data-act="install">${icon('download')} Install Watchlog as an app</button>`;
    else if (isAppleMobile()) installHTML = '<p class="note">To install on iPhone or iPad: tap <b>Share</b>, then <b>Add to Home Screen</b>.</p>';
    else if (/Android/.test(navigator.userAgent)) installHTML = '<p class="note">To install: in Chrome\'s <b>⋮</b> menu choose <b>Add to Home screen</b>, then <b>Install</b>. If the menu shows <b>Open in Chrome</b>, you\'re in another app\'s built-in browser, which can only make shortcuts: tap <b>Open in Chrome</b> first.</p>';
    else installHTML = '<p class="note">To install: open your browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>';
  }
  box.innerHTML = `<h3>${icon('phone')} This device</h3>
    ${installHTML}
    <p class="muted small" data-storage>Checking storage…</p>
    <button type="button" class="btn ghost danger" data-act="erase">${icon('trash')} Erase everything on this device</button>`;
  let kept = false;
  try { kept = await navigator.storage?.persisted?.(); } catch { /* unknown */ }
  const el = box.querySelector('[data-storage]');
  if (el) {
    el.textContent = kept
      ? 'Your browser has promised to keep this data.'
      : 'Your browser may clear this data if the device runs low on space. Installing the app and keeping sync on protects you.';
  }
}

// ---- Setup pages ------------------------------------------------------------

function firstHTML() {
  return `${bar('Set up sync', true)}
  <form class="stack" data-form="first" autocomplete="off">
    <p class="lead">You need a free GitHub account with an <b>empty private repository</b> and an <b>access token</b> for it. The setup guide walks you through it.</p>
    <label class="fld"><span>GitHub username</span><input name="owner" required autocapitalize="off" spellcheck="false" placeholder="your-username"></label>
    <label class="fld"><span>Private repository name</span><input name="repo" required autocapitalize="off" spellcheck="false" value="watchlog-data"></label>
    <label class="fld"><span>Access token</span><input name="token" type="password" required autocomplete="off" placeholder="github_pat_…"></label>
    <label class="fld"><span>Passphrase</span><input name="pass" type="password" required minlength="10" autocomplete="new-password" placeholder="At least 10 characters"></label>
    <label class="fld"><span>Type the passphrase again</span><input name="pass2" type="password" required autocomplete="new-password"></label>
    <p class="note">${icon('lock')}<span>Pick something long you'll remember, like four random words. It never leaves this device. If you forget it, nobody can unlock the synced copy, not even you. Each device still keeps its own copy.</span></p>
    ${errSlot}
    <button class="btn primary wide">Connect</button>
  </form>`;
}

function codeHTML() {
  return `${bar('Link this device', true)}
  <form class="stack" data-form="code" autocomplete="off">
    <p class="lead">On a device that already syncs, open <b>Settings → Link another device</b> to get a setup code. Paste it here.</p>
    <label class="fld"><span>Setup code</span><textarea name="code" rows="4" required class="code-box" placeholder="WL1-…" spellcheck="false" autocapitalize="off"></textarea></label>
    <label class="fld"><span>Passphrase</span><input name="pass" type="password" required autocomplete="current-password"></label>
    ${errSlot}
    <button class="btn primary wide">Link this device</button>
  </form>`;
}

function shareHTML() {
  return `${bar('Link another device', true)}
  <div class="stack">
    <ol class="steps">
      <li>Open Watchlog on the other device, at the same web address.</li>
      <li>Go to <b>Settings → Link with a setup code</b>.</li>
      <li>Paste this code and type your passphrase.</li>
    </ol>
    <textarea class="code-box" readonly rows="5" data-code aria-label="Setup code">Making the code…</textarea>
    <button type="button" class="btn primary" data-act="copy">${icon('copy')} Copy code</button>
    <p class="note">${icon('shield')}<span>The code is locked with your passphrase, so it's fine to send it to yourself by email or chat. Without the passphrase it's useless.</span></p>
  </div>`;
}

async function makeCode() {
  try {
    const code = await setupCode();
    const box = root?.querySelector('[data-code]');
    if (box) box.value = code;
  } catch (e) {
    toast(`Could not make a code: ${e.message}`);
  }
}

// ---- Events -------------------------------------------------------------------

async function onSubmit(ev) {
  const form = ev.target;
  const kind = form.dataset.form;
  const data = Object.fromEntries(new FormData(form));
  const btn = form.querySelector('button:not([type="button"])');
  const err = form.querySelector('[data-err]');
  const showErr = (msg) => {
    err.textContent = msg;
    err.hidden = !msg;
  };
  showErr('');
  if (kind === 'first') {
    if (data.pass.length < 10) return showErr('Use at least 10 characters for the passphrase.');
    if (data.pass !== data.pass2) return showErr("The two passphrases don't match.");
  }
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = kind === 'token' ? 'Checking…' : 'Unlocking…';
  busy = true;
  try {
    if (kind === 'first') await connectFirstDevice({ owner: data.owner, repo: data.repo, token: data.token, passphrase: data.pass });
    else if (kind === 'code') await connectWithCode(data.code, data.pass);
    else if (kind === 'unlock') await unlockWith(data.pass);
    else if (kind === 'token') await replaceToken(data.token);
    busy = false;
    if (view !== 'main') setView('main');
    else drawSync();
    const st = syncState();
    toast(st.status === 'ok' ? 'Sync is on. Your list is up to date.' : st.error || 'Sync is on.');
  } catch (e) {
    busy = false;
    btn.disabled = false;
    btn.innerHTML = label;
    if (e.name === 'WrongPassphraseError') {
      showErr(kind === 'code' ? "That passphrase doesn't open this setup code." : "That passphrase doesn't unlock the synced list.");
    } else {
      showErr(e.message || String(e));
    }
  }
  return undefined;
}

async function onClick(ev) {
  const v = ev.target.closest('[data-view]');
  if (v) return setView(v.dataset.view);
  const act = ev.target.closest('[data-act]')?.dataset.act;
  if (act === 'sync-now') {
    syncNow();
  } else if (act === 'copy') {
    const box = root.querySelector('[data-code]');
    if (!box.value.startsWith('WL1-')) return undefined;
    try {
      await navigator.clipboard.writeText(box.value);
      toast('Setup code copied');
    } catch {
      box.select();
      toast('Select the code and copy it');
    }
  } else if (act === 'disconnect') {
    if (confirm('Stop syncing on this device?\n\nYour list stays on this device, and the locked copy stays on GitHub.')) {
      await disconnect();
      drawSync();
    }
  } else if (act === 'export') {
    const entries = store.list();
    downloadFile(`watchlog-backup-${todayISO()}.json`, JSON.stringify({ app: 'watchlog', type: 'backup', exportedAt: new Date().toISOString(), entries }, null, 2));
    toast(`Saved ${entries.length} title${entries.length === 1 ? '' : 's'} to a file`);
  } else if (act === 'install') {
    await promptInstall();
    drawDevice();
  } else if (act === 'erase') {
    if (confirm('Erase everything on this device?\n\nThis removes your list, posters and sync settings from this device only. Your other devices and the locked copy on GitHub are not touched.')) {
      await eraseEverything();
      location.reload();
    }
  }
  return undefined;
}

async function onChange(ev) {
  const input = ev.target;
  if (input.matches('[data-netflix]') && input.files?.[0]) {
    const file = input.files[0];
    input.value = '';
    openNetflixImport(file);
    return;
  }
  if (!input.matches('[data-import]') || !input.files?.[0]) return;
  try {
    const data = JSON.parse(await input.files[0].text());
    const list = Array.isArray(data) ? data : data.entries;
    if (!Array.isArray(list)) throw new Error('not a backup');
    const valid = list.filter((e) => e && typeof e.id === 'string' && !e.deleted && KINDS[e.kind] && typeof e.title === 'string');
    // Titles removed since the backup was made come back; for the rest, the newer copy wins.
    const removed = new Set(store.all().filter((e) => e.deleted).map((e) => e.id));
    let n = 0;
    for (const e of valid.filter((x) => removed.has(x.id))) {
      await store.save(e);
      n++;
    }
    n += await store.applyRemote(valid.filter((x) => !removed.has(x.id)));
    scheduleSync(1000);
    toast(n ? `Restored ${n} title${n === 1 ? '' : 's'}` : 'Nothing new in that backup');
  } catch {
    toast("That file isn't a Watchlog backup.");
  }
  input.value = '';
}
