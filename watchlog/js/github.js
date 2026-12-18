// Reads and writes the locked list in your private GitHub repository.
// Only the locked (encrypted) file is ever sent.

import { utf8ToBase64, base64ToUtf8 } from './vault.js';

const DEFAULT_API = 'https://api.github.com';
export const VAULT_FILE = 'watchlog.vault.json';

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

function explain(status, detail) {
  switch (status) {
    case 401:
      return 'GitHub rejected the access token. It may be mistyped or expired.';
    case 403:
      return /rate limit/i.test(detail)
        ? 'GitHub is limiting requests right now. Try again in a few minutes.'
        : 'The access token is not allowed to change this repository. Give it "Contents: Read and write" access.';
    case 404:
      return 'Cannot find that repository. Check the username and repository name, and that the token has access to it.';
    case 409:
    case 422:
      return 'The synced copy changed at the same moment. Trying again.';
    default:
      return `GitHub error ${status}${detail ? `: ${detail}` : ''}`;
  }
}

export class GitHubStore {
  constructor({ owner, repo, token, path = VAULT_FILE }) {
    this.owner = String(owner || '').trim();
    this.repo = String(repo || '').trim();
    this.token = String(token || '').trim();
    this.path = path;
    // Only used by the local test server; ignored in normal use.
    this.api = (typeof localStorage !== 'undefined' && localStorage.getItem('watchlog:apiBase')) || DEFAULT_API;
  }

  repoUrl(suffix = '') {
    return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}${suffix}`;
  }

  async request(method, url, body) {
    let res;
    try {
      res = await fetch(this.api + url, {
        method,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new GitHubError('Cannot reach GitHub. Check your internet connection.', 0);
    }
    if (res.ok) return res.status === 204 ? null : res.json();
    let detail = '';
    try {
      detail = (await res.json()).message || '';
    } catch { /* no details */ }
    throw new GitHubError(explain(res.status, detail), res.status);
  }

  async checkRepo() {
    const info = await this.request('GET', this.repoUrl());
    return { isPrivate: Boolean(info.private) };
  }

  /** The stored file as text, or null if there is none yet. */
  async read() {
    let file;
    try {
      file = await this.request('GET', this.repoUrl(`/contents/${this.path}`));
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
    let b64 = file.content;
    if (!b64 || file.encoding !== 'base64') {
      // Files over 1 MB come without content; fetch them by their hash.
      b64 = (await this.request('GET', this.repoUrl(`/git/blobs/${file.sha}`))).content;
    }
    return { sha: file.sha, text: base64ToUtf8(b64) };
  }

  /** Save the file. Pass the sha from read() so a newer copy is never overwritten. */
  async write(text, sha) {
    const res = await this.request('PUT', this.repoUrl(`/contents/${this.path}`), {
      message: 'Update list',
      content: utf8ToBase64(text),
      ...(sha ? { sha } : {}),
    });
    return res.content.sha;
  }
}
