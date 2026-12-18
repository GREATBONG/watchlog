// Storage on this device (IndexedDB).
//   entries – your list (this is what gets synced)
//   meta    – cached synopses and episode names (re-downloadable, never synced)
//   posters – cached poster images (never synced)
//   kv      – settings, including the sync key

const DB_NAME = 'watchlog';
const DB_VERSION = 1;
const STORES = [
  ['entries', 'id'],
  ['meta', 'key'],
  ['posters', 'url'],
  ['kv', 'k'],
];

let opening = null;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const idb = req.result;
      for (const [name, keyPath] of STORES) {
        if (!idb.objectStoreNames.contains(name)) idb.createObjectStore(name, { keyPath });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run(store, mode, fn) {
  const idb = await open();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(store, mode);
    let result;
    const req = fn(tx.objectStore(store));
    if (req) req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const db = {
  get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
  all: (store) => run(store, 'readonly', (s) => s.getAll()),
  keys: (store) => run(store, 'readonly', (s) => s.getAllKeys()),
  put: (store, value) => run(store, 'readwrite', (s) => s.put(value)),
  putMany: (store, values) => run(store, 'readwrite', (s) => { for (const v of values) s.put(v); }),
  del: (store, key) => run(store, 'readwrite', (s) => s.delete(key)),
  delMany: (store, keys) => run(store, 'readwrite', (s) => { for (const k of keys) s.delete(k); }),
};

export const kv = {
  get: async (k) => (await db.get('kv', k))?.v,
  set: (k, v) => db.put('kv', { k, v }),
  del: (k) => db.del('kv', k),
};

/** Remove everything this app stored on this device. */
export async function eraseEverything() {
  const idb = await open();
  idb.close();
  opening = null;
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
  if (self.caches) for (const k of await caches.keys()) await caches.delete(k);
  localStorage.clear();
}
