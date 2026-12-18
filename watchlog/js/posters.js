// Poster images: downloaded once, kept on this device, shown offline after.
// Posters are never synced; each device fetches its own copies.

import { db } from './db.js';

const ready = new Map(); // url -> object URL
const inflight = new Map();
const MAX_PARALLEL = 6;
let active = 0;
const queue = [];

function limited(task) {
  return new Promise((resolve, reject) => {
    queue.push([task, resolve, reject]);
    pump();
  });
}

function pump() {
  while (active < MAX_PARALLEL && queue.length) {
    const [task, resolve, reject] = queue.shift();
    active++;
    task().then(resolve, reject).finally(() => {
      active--;
      pump();
    });
  }
}

async function resolvePoster(url) {
  const cached = await db.get('posters', url);
  if (cached?.blob) return { src: URL.createObjectURL(cached.blob), keep: true };
  try {
    const blob = await limited(async () => {
      const res = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error(String(res.status));
      return res.blob();
    });
    await db.put('posters', { url, blob, at: Date.now() });
    return { src: URL.createObjectURL(blob), keep: true };
  } catch {
    // Could not save it (offline, or the server refused): try loading it directly.
    return { src: url, keep: false };
  }
}

export function posterSrc(url) {
  if (ready.has(url)) return Promise.resolve(ready.get(url));
  if (!inflight.has(url)) {
    inflight.set(url, resolvePoster(url).then(({ src, keep }) => {
      inflight.delete(url);
      if (keep) ready.set(url, src);
      return src;
    }));
  }
  return inflight.get(url);
}

async function load(img) {
  const url = img.dataset.poster;
  if (!url) return;
  img.addEventListener('load', () => img.classList.add('loaded'), { once: true });
  img.addEventListener('error', () => img.remove(), { once: true });
  img.src = await posterSrc(url);
}

const observer = 'IntersectionObserver' in window
  ? new IntersectionObserver((items) => {
    for (const it of items) {
      if (!it.isIntersecting) continue;
      observer.unobserve(it.target);
      load(it.target);
    }
  }, { rootMargin: '600px' })
  : null;

/** Start loading every poster image inside `root` as it nears the screen. */
export function showPosters(root) {
  for (const img of root.querySelectorAll('img[data-poster]:not([src])')) {
    const known = ready.get(img.dataset.poster);
    if (known) {
      // Already on this device: show it at once, without fading in again.
      img.classList.add('loaded', 'instant');
      img.addEventListener('error', () => img.remove(), { once: true });
      img.src = known;
    } else if (observer) observer.observe(img);
    else load(img);
  }
}

/** Delete saved posters that no title uses any more. */
export async function prunePosters(usedUrls) {
  const used = new Set(usedUrls);
  const unused = (await db.keys('posters')).filter((u) => !used.has(u));
  if (unused.length) await db.delMany('posters', unused);
}
