// Local test server: serves the app on two ports (two "devices" with separate
// storage) and a pretend GitHub API at /__gh/ that both share, kept in memory.
// Run: node dev/server.mjs   then open http://localhost:5173 and :5174
// In the app's console: localStorage.setItem('watchlog:apiBase', location.origin + '/__gh')
// Test token: test-token   (repo "public-repo" pretends to be public)

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DEV = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DEV, '../watchlog');
const PORTS = [5173, 5174];
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const files = new Map(); // "owner/repo/path" -> { sha, content (base64) }
let writes = 0;

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const readBody = (req) => new Promise((resolve) => {
  let data = '';
  req.on('data', (c) => { data += c; });
  req.on('end', () => resolve(data));
});

async function fakeGitHub(req, res, url) {
  if (url.pathname === '/__gh/_debug') {
    return send(res, 200, { writes, files: [...files].map(([k, f]) => ({ key: k, sha: f.sha, text: Buffer.from(f.content, 'base64').toString('utf8') })) });
  }
  if (req.headers.authorization !== 'Bearer test-token') return send(res, 401, { message: 'Bad credentials' });
  const m = url.pathname.match(/^\/__gh\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
  if (!m) return send(res, 404, { message: 'Not Found' });
  const [, owner, repo, rest = ''] = m;
  if (repo === 'missing-repo') return send(res, 404, { message: 'Not Found' });
  if (!rest) return send(res, 200, { full_name: `${owner}/${repo}`, private: repo !== 'public-repo' });

  const contents = rest.match(/^\/contents\/(.+)$/);
  if (contents) {
    const key = `${owner}/${repo}/${decodeURIComponent(contents[1])}`;
    const current = files.get(key);
    if (req.method === 'GET') {
      if (!current) return send(res, 404, { message: 'Not Found' });
      // GitHub wraps base64 in lines; the app must cope with that.
      return send(res, 200, { sha: current.sha, encoding: 'base64', content: current.content.replace(/(.{60})/g, '$1\n') });
    }
    if (req.method === 'PUT') {
      const body = JSON.parse(await readBody(req));
      if (current && !body.sha) return send(res, 422, { message: '"sha" wasn\'t supplied.' });
      if (current && body.sha !== current.sha) return send(res, 409, { message: 'is at a different sha' });
      const sha = createHash('sha1').update(body.content).digest('hex');
      files.set(key, { sha, content: body.content });
      writes++;
      return send(res, current ? 200 : 201, { content: { sha } });
    }
  }
  return send(res, 404, { message: 'Not Found' });
}

async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/__gh/')) return fakeGitHub(req, res, url);
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  if (rel === '/share-target') rel = '/index.html'; // what the service worker does when installed
  if (rel === '/__dev/fake-passkey.js') return send(res, 200, await readFile(path.join(DEV, 'fake-passkey.js')), TYPES['.js']);
  const file = path.resolve(ROOT, `.${rel}`);
  if (!file.startsWith(ROOT)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    let body = await readFile(file);
    // Test only: a pretend fingerprint reader (does nothing unless turned on; see dev/fake-passkey.js).
    if (path.extname(file) === '.html') body = String(body).replace('<head>', '<head>\n  <script src="/__dev/fake-passkey.js"></script>');
    send(res, 200, body, TYPES[path.extname(file)] || 'application/octet-stream');
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
  return undefined;
}

for (const port of PORTS) {
  http.createServer(handler).listen(port, () => console.log(`Watchlog test server: http://localhost:${port}`));
}
