// Keeps Steep's books in step with GitHub from the Pencil page. Same settings, files and index as syncBooks() in index.html.
// Always read, merge, write: nothing on GitHub is replaced without its highlights being joined in first.
import { getBook, shelf, afterSync } from './pencil-book.js';
const Books = window.SteepBooks, INDEX = 'books/index.json';

export function config() {
  try { const c = JSON.parse(localStorage.getItem('folio_github_sync_config_v1')); return c && c.owner && c.repo && c.token ? c : null; } catch { return null; }
}
const fail = (kind, msg) => Object.assign(new Error(msg), { kind });
async function call(cfg, path, body) {
  const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
  let res;
  try {
    res = await fetch(body ? url : `${url}?ref=${encodeURIComponent(cfg.branch || 'main')}`, {
      method: body ? 'PUT' : 'GET', cache: 'no-store', body: body && JSON.stringify({ ...body, branch: cfg.branch || 'main' }),
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${cfg.token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(body && { 'Content-Type': 'application/json' }) },
    });
  } catch { throw fail('offline', 'No connection'); }
  if (res.status === 404 && !body) return null;
  if (res.status === 409 || res.status === 422) throw fail('conflict', 'Changed meanwhile');
  if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) throw fail('busy', 'GitHub asked us to wait');
  if ([401, 403, 404].includes(res.status)) throw fail('access', 'GitHub refused the token');
  if (!res.ok) throw fail('busy', `GitHub returned ${res.status}`);
  return res.json();
}
async function read(cfg, path) {
  const f = await call(cfg, path); if (!f) return { data: null };
  if (!f.content) throw fail('large', `${path} is too large to read`);
  return { sha: f.sha, data: JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(f.content.replace(/\s/g, '')), (c) => c.charCodeAt(0)))) };
}
function write(cfg, path, data, sha, message) {
  const bytes = new TextEncoder().encode(JSON.stringify(data, null, 2)); let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return call(cfg, path, { message, content: btoa(s), ...(sha && { sha }) });
}
async function patiently(fn) {
  for (let n = 0; ; n++) {
    try { return await fn(); } catch (e) { if (e.kind !== 'conflict' || n >= 5) throw e; await new Promise((r) => setTimeout(r, 400 * (n + 1) + Math.random() * 400)); }
  }
}

async function one(cfg, id, index) {
  const item = index.items[id], local = await getBook(id);
  if (!local || local.deleted) return;
  if (item && item.d && item.u >= (local.updatedAt || 0)) return; // removed on another device: Steep clears it away
  const news = item && !item.d && item.u > (local.syncedAt || 0) && item.u !== local.updatedAt;
  if (!local.dirty && !news && item) return;
  let joined, u;
  await patiently(async () => {
    const path = `books/${id}.json`, there = await read(cfg, path);
    joined = there.data ? Books.mergeBooks(local, there.data) : local;
    if (!local.dirty && there.data) { u = item.u; return; } // only bringing changes in
    // Other devices look only at a higher number, so it must pass everything they may have seen
    const seen = Math.max((item && item.u) || 0, (there.data && there.data.updatedAt) || 0);
    u = local.updatedAt > seen ? local.updatedAt : Math.max(Date.now(), seen + 1);
    const out = { ...joined, updatedAt: u }; delete out.dirty; delete out.syncedAt;
    await write(cfg, path, out, there.sha, `Book: ${local.title}`);
    index.changed = true;
  });
  if (index.changed) {
    await patiently(async () => {
      const now = await read(cfg, INDEX), data = now.data || { version: 1, items: {} }; data.items ||= {};
      if ((data.items[id]?.u || 0) > u) return; // a later write has already been noted
      const next = { ...data.items[id], u, t: local.title }; delete next.d; if (joined.file?.up) next.f = 1;
      data.items[id] = next; data.updatedAt = Date.now();
      await write(cfg, INDEX, data, now.sha, 'Update bookshelf');
    });
    index.changed = false;
  }
  await afterSync(joined, u, local.updatedAt);
}

let running = null, more = false;
// ids: the books to bring in step; without it, every book on this device
export function sync(ids) {
  if (running) { more = true; return running.then(() => (more ? ((more = false), sync(ids)) : undefined)); }
  running = (async () => {
    const cfg = config(); if (!cfg) return;
    if (!navigator.onLine) throw fail('offline', 'No connection');
    const index = (await read(cfg, INDEX)).data || { items: {} }; index.items ||= {};
    for (const id of ids || (await shelf()).map((b) => b.id)) await one(cfg, id, index);
  })().finally(() => { running = null; });
  return running;
}
