// Steep Pencil: read PDFs and Steep's EPUB books with Apple Pencil. PDFs, their marks and all handwriting are stored in
// this browser (IndexedDB "steep_pencil"). Highlights in EPUB books go into Steep's own shelf, see pencil-book.js.
import * as pdfjs from './vendor/pdfjs/pdf.min.mjs';
import * as B from './pencil-book.js';
import { lookupWord, isName, findMeaning } from './pencil-words.js';
import { setup as setupWords, sentence, around } from './pencil-mywords.js';
import { sync, config as syncConfig } from './pencil-sync.js';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 3200); }

/* ---------- storage ---------- */
let dbp;
function db() {
  return (dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open('steep_pencil', 1);
    r.onupgradeneeded = () => ['docs', 'files', 'marks'].forEach((s) => r.result.createObjectStore(s, { keyPath: 'id' }));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
}
async function tx(stores, mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(stores, mode);
    const r = fn(t);
    t.oncomplete = () => ok(r && r.result);
    t.onerror = t.onabort = () => no(t.error || new Error('Storage failed'));
  });
}
const get = (s, id) => tx([s], 'readonly', (t) => t.objectStore(s).get(id));
const all = (s) => tx([s], 'readonly', (t) => t.objectStore(s).getAll());
const put = (s, v) => tx([s], 'readwrite', (t) => t.objectStore(s).put(v));

/* ---------- colours ---------- */
const PAPERS = { White: ['#ffffff', '#1d1b18'], Cream: ['#f7efdf', '#2e2519'], Sepia: ['#ecdcbd', '#3b2c1a'], Grey: ['#d9d9d6', '#232323'], Dim: ['#2d2d2d', '#d2cec6'], Dark: ['#161615', '#cfcac0'] };
const INKS = { ink: ['#23201c', '#ece7db'], blue: ['#1f4fa3', '#8fb6ff'], red: ['#b3261e', '#ff9d92'], green: ['#23703a', '#8fd6a0'] };
const HLS = { yellow: ['#ffe27a', '#5e4d08'], green: ['#bfe8b0', '#23522b'], blue: ['#b9dcff', '#1d466b'], pink: ['#ffc9d6', '#683040'] };
const WIDTHS = [1.1, 1.8, 3];
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const luma = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;

const prefs = Object.assign({ paper: 'Cream', custom: '#e4ecdf', tool: 'pen', ink: 'ink', hl: 'yellow', width: 1, two: false, size: 2 },
  (() => { try { return JSON.parse(localStorage.getItem('steep_pencil_prefs')) || {}; } catch { return {}; } })());
function savePrefs() { try { localStorage.setItem('steep_pencil_prefs', JSON.stringify(prefs)); } catch { /* private mode */ } }
let paper, ink, dark;
function applyPaper() {
  const c = prefs.paper === 'custom' ? [prefs.custom, luma(rgb(prefs.custom)) > 120 ? '#211d18' : '#f1ede4'] : PAPERS[prefs.paper];
  [paper, ink] = c;
  dark = luma(rgb(paper)) <= 120;
  const s = document.documentElement.style;
  s.setProperty('--bg', paper); s.setProperty('--fg', ink); s.setProperty('--accent', dark ? '#e8a15c' : '#a34a08');
  s.colorScheme = dark ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', dark);
  $('meta[name=theme-color]').content = paper;
}
const tone = (pair) => pair[dark ? 1 : 0];

/* ---------- shelf ---------- */
async function drawShelf() {
  const [docs, marks, books] = await Promise.all([all('docs'), all('marks'), B.shelf().catch(() => [])]);
  const by = new Map(marks.map((m) => [m.id, m.items]));
  docs.sort((a, b) => b.opened - a.opened);
  books.sort((a, b) => (a.archived - b.archived) || (((b.pos || {}).t || b.savedAt) - ((a.pos || {}).t || a.savedAt)));
  $('#books').replaceChildren(...books.map((b) => {
    const n = b.highlights.length, p = Math.round(((b.pos || {}).p || 0) * 100);
    const thumb = el('span', { className: 'thumb' }); if (/^data:image\//.test(b.cover || '')) thumb.append(el('img', { src: b.cover, alt: '' }));
    return el('li', {}, el('button', { className: 'open', onclick: () => openDoc(b.id) }, thumb, el('span', { className: 'words' },
      el('span', { className: 'name', textContent: b.title }),
      el('span', { className: 'meta', textContent: [b.author, b.archived ? 'Finished' : p ? `${p}% read` : 'Not started', n && `${n} highlight${n > 1 ? 's' : ''}`].filter(Boolean).join(' · ') }))));
  }));
  $('#booksPart').hidden = !books.length; $('#docsPart').hidden = !docs.length;
  $('#docs').replaceChildren(...docs.map((d) => {
    const n = new Set((by.get(d.id) || []).filter((m) => m.type === 'hl').map((m) => m.g || m.id)).size;
    const open = el('button', { className: 'open', onclick: () => openDoc(d.id) },
      el('span', { className: 'name', textContent: d.name }),
      el('span', { className: 'meta', textContent: `Page ${d.page} of ${d.pages}${n ? ` · ${n} highlight${n > 1 ? 's' : ''}` : ''}` }));
    const del = el('button', { className: 'icon', ariaLabel: `Remove ${d.name}`, innerHTML: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>' });
    del.onclick = async () => {
      if (!del.dataset.sure) { del.dataset.sure = 1; del.style.color = '#c0392b'; toast('Tap again to remove this PDF and its marks'); setTimeout(() => { delete del.dataset.sure; del.style.color = ''; }, 3200); return; }
      await tx(['docs', 'files', 'marks'], 'readwrite', (t) => { ['docs', 'files', 'marks'].forEach((s) => t.objectStore(s).delete(d.id)); });
      drawShelf();
    };
    return el('li', {}, open, del);
  }));
  $('#backup').hidden = !docs.length && !marks.length; words.count();
}
const loadPdf = (data) => {
  const task = pdfjs.getDocument({ data, isEvalSupported: false, standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', import.meta.url).href });
  task.onPassword = (cb, why) => { const p = prompt(why === 2 ? 'That password did not work. Try again:' : 'This PDF is locked. Password:'); if (p === null) task.destroy(); else cb(p); };
  return task.promise;
};
async function digest(buf) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join(''); }
async function addFiles(files) {
  let last;
  for (const f of files) {
    try {
      toast(`Adding ${f.name}…`);
      const buf = await f.arrayBuffer();
      if (/\.epub$/i.test(f.name) || f.type === 'application/epub+zip') { await new Promise((ok) => setTimeout(ok, 30)); last = (await B.addEpub(buf)).id; continue; }
      const id = await digest(buf);
      if (!(await get('docs', id))) {
        const p = await loadPdf(new Uint8Array(buf.slice(0)));
        const meta = { id, name: f.name.replace(/\.pdf$/i, ''), pages: p.numPages, page: 1, opened: Date.now() };
        p.destroy();
        await tx(['docs', 'files'], 'readwrite', (t) => { t.objectStore('files').put({ id, data: buf }); t.objectStore('docs').put(meta); });
      }
      last = id;
    } catch (e) {
      console.error(e);
      toast(e && e.name === 'QuotaExceededError' ? 'There is not enough free space for this PDF.' : /\.epub$/i.test(f.name) ? e.message : `${f.name} could not be opened as a PDF.`);
    }
  }
  if (last) { navigator.storage?.persist?.().catch(() => {}); if (files.length === 1) await openDoc(last); else { $('#toast').hidden = true; drawShelf(); } }
}

/* ---------- document ---------- */
let pdf, bk = null, fromSteep = false; // bk: the open EPUB as { book, layout }, or null for a PDF
let meta, items = [], undo = [], redo = [], left = 1;
let zoom = 1, ox = 0, oy = 0, sheet = null, showing = 0;
const pageInfo = new Map(); // n -> {w, h, vp, words}
const rendered = new Map(); // key -> canvas

async function openDoc(id) {
  try {
    if (/^bk-/.test(id)) return await openBook(id);
    const [m, f, k] = await Promise.all([get('docs', id), get('files', id), get('marks', id)]);
    pdf = await loadPdf(new Uint8Array(f.data.slice(0)));
    meta = m; items = k ? k.items : []; undo = []; redo = [];
    pageInfo.clear(); dropRendered();
    meta.opened = Date.now(); put('docs', meta);
    enter();
    await go(meta.page, false, true);
  } catch (e) { console.error(e); toast(e.plain || 'This file could not be opened.'); }
}
function enter() {
  $('#shelf').hidden = true; $('#words').hidden = true; $('#reader').hidden = false; $('#toast').hidden = true;
  $('#title').textContent = meta.name; $('#seek').max = meta.pages; $('#pdfOut').hidden = $('#textRow').hidden = false;
  $(bk ? '#pdfOut' : '#textRow').hidden = true; $('#tabs').hidden = false; $('[data-tab=contents]').hidden = !bk; $('#syncBtn').hidden = !bk; $('#returnPill').hidden = true; tab = 'marks'; contexts.clear();
  zoom = 1; ox = oy = 0; $('#reader').classList.toggle('isBook', !!bk); $('#reader').classList.remove('bare'); drawTools();
}
async function openBook(id) {
  const [book, row, k] = await Promise.all([B.getBook(id), B.getFile(id), get('marks', id)]);
  if (!book || !row || row.hash !== book.file.hash) throw Object.assign(new Error('No file'), { plain: 'This book is not on this device yet. Open it once in Steep to download it, then come back.' });
  const layout = new B.BookLayout(book, row, $('#measure'));
  if (/[\u0900-\u097f]/.test(layout.chapters.map((c) => c.html.slice(0, 3000)).join(''))) await Promise.all([400, 700].map((w) => document.fonts.load(`${w} 16px "Steep Devanagari Serif"`, 'अ').catch(() => {})));
  bk = { book, layout, spot: book.pos && layout.chapters[book.pos.c] ? { ...book.pos } : { c: 0, off: 0 }, recounted: new Set() };
  pdf = null; undo = []; redo = []; pageInfo.clear();
  items = (k ? k.items : []).concat((book.highlights || []).map(fromSteepHl));
  meta = { id, name: book.title, pages: 1, page: 0 };
  enter(); await fitBook(true); syncSoon(0);
}
// A highlight from Steep's shelf, in the shape the drawing code uses. "src" stays Steep's own record.
const fromSteepHl = (h) => ({ id: h.id, type: 'hl', ch: h.chapter, c: HLS[h.color] ? h.color : 'yellow', note: h.note || '', text: h.text, src: h });
// Lays the book out again for the present window, bars and text size, and stays at the same words.
let busy = false, again = false, shapeNow = '';
async function fitBook(force) {
  if (busy) { again = true; return; }
  busy = true;
  try {
    do {
      again = false;
      const l = bk.layout, f = frame(), n = prefs.two && innerWidth > innerHeight ? 2 : 1, size = B.SIZES[prefs.size];
      const u = clamp(Math.min(screen.width, screen.height) / 600, 1.05, 1.5), w = (f.w - (n - 1) * GAP) / n / u, h = f.h / u, [t, b] = barHeights(), sig = [w, h, size, n, t, b].join();
      if (!force && sig === shapeNow) break;
      force = false; shapeNow = sig;
      B.shape(w, h, size, (t + 14) / u, (b + 8) / u); l.setSize(size);
      await l.count((p) => toast(`Setting the pages… ${Math.round(p * 100)}%`));
      if (!bk) return;
      meta.pages = l.pages; $('#seek').max = l.pages; pageInfo.clear(); $('#returnPill').hidden = true;
      const at = l.page(bk.spot.c, bk.spot.off === 0 ? 0 : await l.find(bk.spot.c, bk.spot));
      await go(at, !!sheet, true); $('#toast').hidden = true;
    } while (again && bk);
  } finally { busy = false; }
}
function resize(d) {
  const i = clamp(prefs.size + d, 0, B.SIZES.length - 1); if (i === prefs.size) return;
  prefs.size = i; savePrefs(); fitBook();
}
async function closeDoc() {
  closePops(); glideStop(); await saveNow(); await flushPos(); showing++;
  visit = 0; sheet?.remove(); sheet = null; dropRendered(); pdf?.destroy(); pdf = null; bk?.layout.destroy(); const id = meta.id, book = bk; bk = null; meta = null;
  if (book && fromSteep) { location.href = `./#read=${id}`; return; }
  $('#reader').hidden = true; $('#shelf').hidden = false; $('#side').hidden = true;
  drawShelf(); syncSoon(0);
}
let saveTimer, dirty = false;
function changed() { dirty = true; clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 350); drawTools(); if (!$('#side').hidden) drawList(); }
async function saveNow() {
  clearTimeout(saveTimer);
  if (!dirty || !meta) return;
  dirty = false;
  try { await put('marks', { id: meta.id, items: bk ? items.filter((i) => i.type !== 'hl') : items, updated: Date.now() }); }
  catch (e) { dirty = true; console.error(e); toast('Your last marks could not be saved. Free some space on the iPad.'); }
}
addEventListener('pagehide', () => { saveNow(); flushPos(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { saveNow(); flushPos(); } });

// One edit = things added and things removed; undo swaps them back.
function edit(add, del, record = true) {
  const gone = new Set(del.map((i) => i.id));
  items = items.filter((i) => !gone.has(i.id)).concat(add);
  if (record) { undo.push({ add, del }); redo = []; }
  if (bk) toSteep(add, del);
  changed(); drawMarksAll();
}
// Carry a change into Steep's own list of highlights
function toSteep(add, del) {
  const b = bk.book, now = Date.now(), kept = new Set(add.map((i) => i.id)), hls = (l) => l.filter((i) => i.type === 'hl');
  if (!hls(add).length && !hls(del).length) return;
  for (const d of hls(del)) if (!kept.has(d.id)) { b.highlights = b.highlights.filter((h) => h.id !== d.id); b.removed = { ...b.removed, [d.id]: 1, ...(d.src?.ko && { ['ko:' + d.src.ko]: 1 }) }; }
  for (const a of hls(add)) {
    if (b.removed?.[a.id]) a.id = `hl-${now}-${uid().slice(-5)}`; // Steep never brings back a removed id, so undo gives it a new one
    const h = { ...a.src, id: a.id, color: a.c, updatedAt: now };
    if ((h.note || '') !== a.note) { if (a.note) h.note = a.note; else delete h.note; h.noteUpdatedAt = now; }
    a.src = h; const at = b.highlights.findIndex((x) => x.id === a.id);
    b.highlights = at < 0 ? b.highlights.concat(h) : b.highlights.map((x) => (x.id === a.id ? h : x));
  }
  bk.touched = true;
  B.saveBook(b).then(() => syncSoon(6000), () => toast('Your last highlight could not be saved. Free some space on the iPad.'));
}
let posTimer = 0, visit = 0; // visit: the page to go back to while looking at a word's place
function rememberPos() {
  if (visit) return; // only looking something up: the reading place stays where it was
  const p = sheet.papers[0]; if (!p.flow) return;
  bk.touched = true; bk.book.pos = bk.layout.position(p.flow, p.info.c, p.info.k);
  clearTimeout(posTimer); posTimer = setTimeout(flushPos, 800);
}
async function flushPos() { if (!posTimer || !bk) return; clearTimeout(posTimer); posTimer = 0; await B.saveBook(bk.book).then(() => syncSoon(90000), () => {}); }

/* ---------- GitHub sync (EPUB books) ---------- */
let syncTimer = null, syncState = '', firstAsk = 0;
// Highlights go up a few seconds after the last one. Page turns alone wait longer, so they do not flood GitHub.
function syncSoon(wait) {
  if (!syncConfig()) return showSync('off');
  const now = performance.now(); firstAsk ||= now;
  const due = Math.min(now + wait, wait > 20000 ? Infinity : firstAsk + 30000);
  if (wait <= 20000 && syncState !== 'busy') showSync('waiting');
  if (syncTimer && wait > 20000 && syncTimer.due <= due) return;
  clearTimeout(syncTimer?.id); syncTimer = { due, id: setTimeout(syncNow, Math.max(0, due - now)) };
}
async function syncNow() {
  clearTimeout(syncTimer?.id); syncTimer = null; firstAsk = 0;
  if (!syncConfig()) return showSync('off');
  const id = bk?.book.id; showSync('busy');
  try {
    await sync(id ? [id] : null);
    if (!syncTimer) showSync('done'); else if (syncTimer.due - performance.now() > 20000) showSync('done'); else showSync('waiting');
    if (id) await bringIn(id); else if (!meta) drawShelf();
  } catch (e) {
    console.warn('Sync:', e.message); showSync(e.kind === 'offline' ? 'offline' : e.kind === 'access' ? 'access' : 'later');
    if (e.kind !== 'access' && !syncTimer) { const at = performance.now() + 60000; syncTimer = { due: at, id: setTimeout(syncNow, 60000) }; }
  }
}
// Highlights and the place read on another device, brought into the open book
async function bringIn(id) {
  while (live || busy || noted) { await new Promise((ok) => setTimeout(ok, 700)); if (bk?.book.id !== id) return; }
  const stored = await B.getBook(id); if (bk?.book.id !== id || !stored || live) return;
  const was = bk.book.pos?.t || 0, book = Object.assign(bk.book, B.merge(bk.book, stored), { syncedAt: stored.syncedAt });
  const mine = new Map(items.filter((i) => i.type === 'hl').map((i) => [i.id, i])); let news = false;
  const hls = book.highlights.map((h) => { const i = mine.get(h.id); mine.delete(h.id); if (i && (i.src === h || (i.src.updatedAt === h.updatedAt && i.src.note === h.note && i.src.color === h.color))) return i; news = true; return fromSteepHl(h); });
  showBookmarks();
  if (news || mine.size) { items = items.filter((i) => i.type !== 'hl').concat(hls); drawMarksAll(); if (!$('#side').hidden) drawList(); }
  // Go to the newer place only when nothing has been done here yet, never in the middle of reading
  if (!bk.touched && (book.pos?.t || 0) > was && bk.layout.chapters[book.pos.c]) { bk.spot = { ...book.pos }; await fitBook(true); toast('Opened where you stopped on your other device'); }
}
const SYNC = {
  off: ['Not synced', '#8a847c', 'These highlights are only on this device. To sync them, open Steep, tap Sync and connect GitHub.'],
  waiting: ['Saving…', '#d97706', 'Your highlights are safe on this device and are about to go to GitHub.'],
  busy: ['Syncing…', '#d97706', 'Syncing with GitHub…'],
  done: ['Synced', '#16a34a', 'Highlights and your place are on GitHub.'],
  offline: ['Offline', '#8a847c', 'No internet. Your highlights are safe on this device and will sync when you are back online.'],
  later: ['Will retry', '#d97706', 'GitHub did not answer properly. Your highlights are safe here and will be sent again in a minute.'],
  access: ['Sync problem', '#dc2626', 'GitHub refused the access token. Open Steep, tap Sync and check your details. Your highlights are safe on this device.'],
};
function showSync(state) {
  syncState = state; const [label, colour] = SYNC[state], b = $('#syncBtn');
  b.lastElementChild.textContent = label; b.firstElementChild.style.background = colour; b.setAttribute('aria-label', `Sync: ${label}`);
}
$('#syncBtn').onclick = async () => { if (syncState === 'off') return toast(SYNC.off[2]); await syncNow(); toast(SYNC[syncState][2]); };
addEventListener('online', () => syncSoon(1500));
addEventListener('offline', () => { if (syncConfig()) showSync('offline'); });
document.addEventListener('visibilitychange', async () => {
  if (!document.hidden) return syncSoon(500);
  await flushPos(); if (syncTimer) syncNow(); // the last chance before the iPad puts the page to sleep
});

async function step(from, to, dir) {
  const op = from.pop(); if (!op) return;
  to.push(op);
  if (dir < 0) edit(op.del, op.add, false); else edit(op.add, op.del, false);
  const p = await pageOf(op.add[0] || op.del[0]);
  if (!visible().includes(p)) await go(p);
  if (!bk) { const i = op.add[0] || op.del[0]; reveal(p, i.rects ? i.rects[0][1] : i.pts[1]); }
}
async function pageOf(i) {
  if (!bk) return i.page;
  const l = bk.layout; if (typeof i.ch !== 'number') return left;
  if (i.type !== 'hl') return l.page(i.ch, i.at === null ? i.k : await l.find(i.ch, { off: i.at }));
  const spot = i.L || B.locate((await l.prepare(i.ch)).text, i.src);
  return spot ? l.page(i.ch, await l.find(i.ch, { off: spot.start })) : left;
}

/* ---------- page text: every word with its place on the page ---------- */
const meter = document.createElement('canvas').getContext('2d');
async function info(n) {
  if (pageInfo.has(n)) return pageInfo.get(n);
  if (bk) {
    const at = bk.layout.at(n), i = { ...at, w: B.PAGE.w, h: B.PAGE.h, words: [], ready: Promise.resolve() }, ch = await bk.layout.prepare(at.c);
    i.full = ch.text; i.all = ch.words;
    pageInfo.set(n, i); return i;
  }
  const page = await pdf.getPage(n), vp = page.getViewport({ scale: 1 });
  const i = { page, vp, w: vp.width, h: vp.height, words: [] };
  pageInfo.set(n, i);
  i.ready = page.getTextContent().then((tc) => { i.words = wordsOf(tc, vp); }).catch((e) => console.warn('No text on page', n, e));
  return i;
}
function wordsOf(tc, vp) {
  const words = []; let cur = null;
  const close = () => { if (cur) words.push(cur); cur = null; };
  for (const it of tc.items) {
    if (it.str) {
      const m = pdfjs.Util.transform(vp.transform, it.transform);
      const size = Math.hypot(m[2], m[3]) || 1, st = tc.styles[it.fontName] || {};
      const asc = clamp(st.ascent || 0.9, 0.7, 1.05), desc = clamp(Math.abs(st.descent || 0.22), 0.15, 0.35);
      const top = m[5] - asc * size, bot = m[5] + desc * size;
      meter.font = `100px ${st.fontFamily || 'serif'}`;
      const full = meter.measureText(it.str).width || 1;
      const at = (k) => m[4] + (it.width * meter.measureText(it.str.slice(0, k)).width) / full;
      for (const t of it.str.matchAll(/\s+|\S+/g)) {
        if (!t[0].trim()) { close(); continue; }
        const x0 = at(t.index), x1 = at(t.index + t[0].length);
        cur ||= { t: '', r: [] };
        cur.t += t[0];
        const p = cur.r[cur.r.length - 1];
        if (p && Math.abs(p[1] - top) < size * 0.4 && x0 - p[2] < size * 0.4) { p[2] = x1; p[1] = Math.min(p[1], top); p[3] = Math.max(p[3], bot); }
        else cur.r.push([x0, top, x1, bot]);
      }
    }
    if (it.hasEOL) close();
  }
  close();
  return words;
}
function wordAt(words, x, y, strict) {
  let best = -1, bd = Infinity;
  words.forEach((w, i) => w.r.forEach((r) => {
    const dx = Math.max(r[0] - x, 0, x - r[2]), dy = Math.max(r[1] - y, 0, y - r[3]);
    const d = dx + dy * 6;
    if (d < bd) { bd = d; best = i; }
    if (strict && i === best) wordAt.near = dy < (r[3] - r[1]) * 0.8 && dx < (r[3] - r[1]) * 2.5;
  }));
  return best;
}
function span(words, a, b) {
  const rects = [], text = [];
  for (let i = a; i <= b; i++) {
    text.push(words[i].t.replace(/[\u0000-\u001f\u007f-\u009f]/g, ''));
    for (const r of words[i].r) {
      const p = rects[rects.length - 1];
      const overlap = p && Math.min(p[3], r[3]) - Math.max(p[1], r[1]);
      if (p && overlap > (r[3] - r[1]) * 0.5 && r[0] >= p[0]) { p[1] = Math.min(p[1], r[1]); p[2] = Math.max(p[2], r[2]); p[3] = Math.max(p[3], r[3]); }
      else rects.push([...r]);
    }
  }
  return { a, b, text: text.join(' '), rects: rects.map((r) => r.map((v) => Math.round(v * 100) / 100)) };
}

/* ---------- drawing pages ---------- */
function dropRendered() { for (const c of rendered.values()) c.width = c.height = 0; rendered.clear(); }
async function render(n, px) {
  const key = `${n}|${px}|${paper}|${ink}`;
  if (rendered.has(key)) { const c = rendered.get(key); rendered.delete(key); rendered.set(key, c); return c; }
  const i = await info(n);
  const c = el('canvas', { width: px, height: Math.round((px * i.h) / i.w) });
  const ctx = c.getContext('2d', { willReadFrequently: true });
  await i.page.render({ canvasContext: ctx, viewport: i.page.getViewport({ scale: px / i.w }) }).promise;
  recolour(ctx, c.width, c.height);
  rendered.set(key, c);
  for (const [k, old] of rendered) { if (rendered.size <= 5) break; if (!old.isConnected) { old.width = old.height = 0; rendered.delete(k); } }
  return c;
}
// White becomes the paper colour, black becomes the ink colour, and coloured text keeps its hue.
function recolour(ctx, w, h) {
  if (paper === '#ffffff') return;
  const img = ctx.getImageData(0, 0, w, h), d = img.data, bg = rgb(paper), fg = rgb(ink);
  const lut = fg.map((f, k) => Uint8ClampedArray.from({ length: 256 }, (_, g) => f + ((bg[k] - f) * g) / 255));
  const u = new Uint32Array(d.buffer);
  const white = (255 << 24 | bg[2] << 16 | bg[1] << 8 | bg[0]) >>> 0;
  for (let p = 0, q = 0; p < u.length; p++, q += 4) {
    if (u[p] === 0xffffffff) { u[p] = white; continue; }
    const r = d[q], g = d[q + 1], b = d[q + 2], y = (r * 77 + g * 150 + b * 29) >> 8;
    d[q] = lut[0][y] + (r - y); d[q + 1] = lut[1][y] + (g - y); d[q + 2] = lut[2][y] + (b - y);
  }
  ctx.putImageData(img, 0, 0);
}
const two = () => prefs.two && innerWidth > innerHeight && meta.pages > 1;
const visible = () => (two() ? [left, left + 1].filter((n) => n <= meta.pages) : [left]);
const GAP = 4;
const stacked = () => !bk && !two(); // PDFs scroll on from page to page
// The area pages are fitted to. It never depends on whether the bars are showing, so hiding them moves nothing.
// A book page fills the window and keeps its text clear of the bars; a PDF is fitted between them and shows on beneath.
const barHeights = () => [$('#top').offsetHeight, $('#bottom').offsetHeight];
function frame() {
  const [t, b] = barHeights();
  return bk ? { y: 0, w: innerWidth, h: innerHeight } : { y: t, w: innerWidth, h: innerHeight - t - b };
}
// under: turn the page beneath a highlight that is still being drawn.
// n: page. keep: swap without a fade and hold the reader's place. refit: the window or bars changed, so work out the zoom again.
async function go(n, keep, refit, under) {
  const spread = two(), stack = stacked();
  left = clamp(Math.round(n), 1, meta.pages);
  if (spread) left -= (left - 1) % 2;
  const my = ++showing, seen = visible(), ns = stack ? [left - 1, left, left + 1].filter((k) => k >= 1 && k <= meta.pages) : seen;
  $('#seek').value = left;
  $('#where').textContent = `${seen.join('–')} of ${meta.pages}`;
  $('#prev').disabled = left <= 1; $('#next').disabled = seen[seen.length - 1] >= meta.pages;
  const moved = meta.page !== left && !refit;
  if (meta.page !== left) { meta.page = left; if (!bk) keepMeta(); }

  const infos = await Promise.all(ns.map(info)), one = stack ? await info(1) : null;
  if (my !== showing) return;
  const f = frame(), next = el('div', { className: 'sheet' });
  // Where each page lies at zoom 1, which shows a whole page
  let s, x, y;
  if (stack) {
    s = Math.min(f.w / one.w, (f.h - 12) / one.h);
    x = (f.w - one.w * s) / 2; y = f.y + 6;
    if (ns[0] < left) y -= (one.w * s * infos[0].h) / infos[0].w + 10;
  } else {
    const W = infos.reduce((t, i) => t + i.w, 0), H = Math.max(...infos.map((i) => i.h)), g = GAP * (ns.length - 1);
    s = Math.min((f.w - g) / W, f.h / H); x = (f.w - W * s - g) / 2; y = f.y + (f.h - H * s) / 2;
  }
  const fill = stack ? f.w / (one.w * s) : 1;
  let z = zoom; if (refit) z = stack && meta.fit !== 'page' ? Math.max(1, fill * (meta.fit || 1)) : 1;
  const box = { x0: x, y0: y, x1: x, y1: y };
  const papers = infos.map((i, k) => {
    const w = stack ? one.w * s : i.w * s, h = (w * i.h) / i.w, main = ns[k] === left || !stack;
    const div = el('div', { className: 'paper' });
    Object.assign(div.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    const at = { x, y, w, h };
    box.x1 = Math.max(box.x1, x + w); box.y1 = Math.max(box.y1, y + h);
    if (stack) y += h + 10; else x += w + GAP;
    const cap = stack ? (main ? 12e6 : 7e6) : 12e6 / ns.length;
    const dens = Math.min(devicePixelRatio * Math.max(1, z), Math.sqrt(cap / (w * h))), markDens = Math.min(dens, Math.sqrt(cap / 1.5 / (w * h)));
    const marks = el('canvas', { className: 'marks', width: Math.round(w * markDens), height: Math.round(h * markDens) });
    return Object.assign(div, { n: ns[k], info: i, marks, at, main, px: Math.round(w * dens), unit: (w * markDens) / i.w });
  });
  const inner = papers.map((p) => (bk ? bk.layout.flow(p.info.c) : render(p.n, p.px)));
  inner.forEach((q) => q.catch(() => {}));
  const canv = await Promise.all(papers.map((p, k) => (p.main ? inner[k] : null)));
  while (live && !under && my === showing) await new Promise((ok) => setTimeout(ok, 60)); // never swap the page under a stroke
  if (my !== showing) return;
  papers.forEach((p, k) => {
    if (!bk) { if (p.main) p.append(canv[k]); p.append(p.marks); return; }
    const leaf = el('div', { className: 'leaf' }, canv[k]); leaf.style.transform = `scale(${s})`;
    canv[k].style.transform = `translateX(${-p.info.k * B.PAGE.w}px)`; p.flow = canv[k]; p.append(leaf, p.marks);
  });
  Object.assign(next, { papers, box, fill }); next.append(...papers);
  const old = sheet, spot = keep && old && midSpot(papers);
  sheet = next; zoom = z;
  $('#zoomer').append(next);
  if (stack) papers.forEach((p, k) => { if (!p.main) inner[k].then((c) => { if (sheet === next) p.prepend(c); }, () => {}); });
  if (spot && stack) { const p = papers.find((q) => q.n === spot.n); oy = spot.sy - (p.at.y + spot.v * p.at.h) * zoom; ox = innerWidth / 2 - (p.at.x + spot.u * p.at.w) * zoom; }
  else if (!keep || refit) { const p = papers.find((q) => q.n === left); oy = f.y - (p.at.y - (stack && zoom < fill * 0.98 ? 6 : 0)) * zoom; if (refit) ox = innerWidth / 2 - (p.at.x + p.at.w / 2) * zoom; }
  place(true);
  if (bk) {
    for (const p of papers) p.info.words = await bk.layout.words(p.flow, p.info.c, p.info.k);
    if (!bk || sheet !== next) return;
    if (B.BookLayout.pagesIn(papers[0].flow) !== bk.layout.counts[papers[0].info.c] && !bk.recounted.has(bk.layout.key)) setTimeout(recount);
    if (!keep) { const p = papers[0].info; bk.spot = { c: p.c, off: p.k ? p.words[0]?.s ?? 0 : 0 }; }
    if (moved) rememberPos();
  }
  papers.forEach((p) => { drawMarks(p); p.info.ready.then(() => { if (sheet === next && !live) drawMarks(p); }); });
  showBookmarks();
  if (old && !keep) {
    next.style.opacity = 0; next.getBoundingClientRect(); next.style.opacity = 1;
    old.style.opacity = 0; setTimeout(() => discard(old), 300);
  } else if (old) discard(old);
  // Get the next page ready so that turning is immediate.
  const ahead = ns[ns.length - 1] + 1;
  if (!keep && !stack) setTimeout(() => { if (my !== showing || ahead > meta?.pages) return; if (bk) info(ahead); else if (pdf) render(ahead, papers[0].px).catch(() => {}); }, 350);
}
let metaTimer;
function keepMeta() { clearTimeout(metaTimer); const m = visit ? { ...meta, page: visit } : meta; metaTimer = setTimeout(() => put('docs', m).catch(() => {}), 400); }
// The point of the document at the middle of the screen, as a page and a fraction of it
function midSpot(among) {
  const f = frame(), sy = f.y + f.h / 2, wy = (sy - oy) / zoom, wx = (innerWidth / 2 - ox) / zoom;
  const p = sheet.papers.filter((q) => among.some((a) => a.n === q.n)).sort((a, b) => Math.abs(a.at.y + a.at.h / 2 - wy) - a.at.h / 2 - (Math.abs(b.at.y + b.at.h / 2 - wy) - b.at.h / 2))[0];
  return p && { n: p.n, sy, v: (wy - p.at.y) / p.at.h, u: (wx - p.at.x) / p.at.w };
}
// Saved page counts can be out of date after an iPad update: count again and stay at the same words
async function recount() {
  if (!bk) return; const l = bk.layout; bk.recounted.add(l.key); l.distrust = true; await fitBook(true); l.distrust = false;
}
function discard(s) { s.papers.forEach((p) => { p.marks.width = p.marks.height = 0; }); s.remove(); }
const turn = (d) => { if (busy) return; const n = left + d * (two() ? 2 : 1); if (n >= 1 && n <= meta.pages) { closePops(); glideStop(); go(n); } };
const wide = () => (sheet.box.x1 - sheet.box.x0) * zoom > innerWidth + 2; // is there more to see sideways?
const tall = () => stacked() || (sheet.box.y1 - sheet.box.y0) * zoom > frame().h + 2;
function place(still) {
  if (!sheet) return;
  const f = frame(), b = sheet.box, hold = (o, lo, hi, a, len) => ((hi - lo) * zoom <= len + 1 ? a + (len - (hi - lo) * zoom) / 2 - lo * zoom : clamp(o, a + len - hi * zoom, a - lo * zoom));
  ox = hold(ox, b.x0, b.x1, 0, f.w); oy = hold(oy, b.y0, b.y1, f.y, f.h);
  $('#zoomer').style.transform = zoom === 1 && Math.abs(ox) < 0.01 && Math.abs(oy) < 0.01 ? '' : `translate(${ox}px,${oy}px) scale(${zoom})`;
  if (still || !stacked() || live) return;
  // Scrolled on to another page: make that the current one, and bring in its neighbours
  const wy = (f.y + f.h / 2 - oy) / zoom, p = sheet.papers.find((q) => wy >= q.at.y - 5 && wy < q.at.y + q.at.h + 5);
  if (p && p.n !== left) go(p.n, true);
}
function zoomTo(z, cx, cy) { z = clamp(z, 1, Math.max(5, sheet.fill * 4)); ox = cx - ((cx - ox) * z) / zoom; oy = cy - ((cy - oy) * z) / zoom; zoom = z; place(); }
// The zoom chosen for a PDF is remembered with it
function keepZoom() { if (bk || !stacked()) return; meta.fit = zoom < 1.03 ? 'page' : Math.abs(zoom / sheet.fill - 1) < 0.04 ? 1 : zoom / sheet.fill; keepMeta(); }
function doubleTap(x, y) {
  const at = Math.abs(zoom / sheet.fill - 1) < 0.04, to = bk || two() ? (zoom > 1.05 ? 1 : 1.6) : at && sheet.fill > 1.03 ? 1 : sheet.fill;
  glideStop(); const q = $('#zoomer'); q.style.transition = 'transform .24s ease'; setTimeout(() => (q.style.transition = ''), 260);
  zoomTo(to, x, y); keepZoom(); sharpen();
}
// Edge taps in a zoomed PDF move on by one screen, with a fade and not a slide
function advance(d) {
  if (!stacked() || (sheet.papers.find((p) => p.n === left) || sheet.papers[0]).at.h * zoom <= frame().h + 2) return turn(d);
  const q = $('#zoomer'); glideStop(); q.style.transition = 'opacity .12s'; q.style.opacity = 0;
  setTimeout(() => { oy -= d * frame().h * 0.88; place(); q.style.opacity = 1; setTimeout(() => (q.style.transition = ''), 140); }, 130);
}
function reveal(p, y) {
  const q = sheet?.papers.find((k) => k.n === p); if (!q || !stacked()) return;
  const f = frame(), sy = oy + (q.at.y + (y / q.info.h) * q.at.h) * zoom;
  if (sy < f.y + 30 || sy > f.y + f.h - 60) { oy += f.y + f.h * 0.55 - sy; place(); }
}
let gliding = 0;
const glideStop = () => { const was = gliding; cancelAnimationFrame(gliding); gliding = 0; return !!was; };
function glide(vx, vy) {
  let t = performance.now(); glideStop();
  const tick = (now) => {
    const dt = Math.min(40, now - t); t = now; ox += vx * dt; oy += vy * dt; const k = Math.exp(-dt / 330); vx *= k; vy *= k;
    place(); gliding = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(tick) : 0;
  };
  gliding = requestAnimationFrame(tick);
}
let sharpTimer;
const sharpen = () => { clearTimeout(sharpTimer); sharpTimer = setTimeout(() => { if (!meta || busy) return; if (!live && !fingers.size) go(left, true); else sharpen(); }, 300); };

/* ---------- marks ---------- */
// Notes are flagged in the left margin, clear of the text.
const marginX = (i) => Math.max(5, Math.min(i.w, ...i.words.map((w) => w.r[0][0])) - 10);
// What to draw on one paper. In a book, marks belong to words, so their place on the page is worked out here.
function viewsOn(p, extra) {
  if (!bk) return items.filter((i) => i.page === p.n).concat(extra || []);
  const { c, k, words, full } = p.info, out = [];
  for (const i of extra ? items.concat(extra) : items) {
    if (i.ch !== c) continue;
    if (i.type === 'hl') {
      const L = (i.L ||= B.locate(full, i.src) || { start: -1, end: -1 });
      const a = words.findIndex((w) => w.e > L.start); let b = words.length - 1; while (b >= 0 && words[b].s >= L.end) b--;
      if (L.start >= 0 && a >= 0 && a <= b) out.push({ ...i, ref: i, rects: span(words, a, b).rects, note: L.start >= words[a].s || a > 0 ? i.note : '' });
    } else {
      const w = i.at === null ? i.k === k && { r: [[B.PAGE.x, 0]] } : words.find((x) => x.s === i.at); if (!w) continue;
      let bx = sideAt(i.bx, w), dy = w.r[0][1];
      if (!i.bx) { const x0 = i.pts[0]; bx = x0 > 522 ? sideAt('r') - 522 : B.PAGE.x - 78; } // written before pages took the shape of the screen
      out.push({ ...i, ref: i, pts: i.pts.map((v, j) => (j % 3 === 0 ? v + bx : j % 3 === 1 ? v + dy : v)) });
    }
  }
  // On a page of another shape a note could run off the edge: move the whole note back in, never single strokes
  const notes = new Map(); for (const v of out) if (v.pts) { const key = `${v.at}${v.bx}`; notes.set(key, (notes.get(key) || []).concat(v)); }
  for (const g of notes.values()) {
    const xs = g.flatMap((v) => v.pts.filter((_, j) => j % 3 === 0)), ys = g.flatMap((v) => v.pts.filter((_, j) => j % 3 === 1));
    const move = (a, size) => { const lo = Math.min(...a), hi = Math.max(...a); return lo < 0 ? -lo : hi > size ? Math.max(size - hi, -lo) : 0; };
    const mx = move(xs, B.PAGE.w), my = move(ys, B.PAGE.h);
    if (mx || my) g.forEach((v) => { v.pts = v.pts.map((n, j) => (j % 3 === 0 ? n + mx : j % 3 === 1 ? n + my : n)); });
  }
  return out;
}
// Margin notes are measured from the edge of the text, marks among the words from their word
const sideAt = (side, w) => (side === 'r' ? B.PAGE.x + B.PAGE.col : side === 'w' ? w.r[0][0] : B.PAGE.x);
function drawMarks(p, preview) {
  const ctx = p.marks.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, p.marks.width, p.marks.height);
  ctx.setTransform(p.unit, 0, 0, p.unit, 0, 0);
  const mine = viewsOn(p, preview);
  for (const h of mine) if (h.type === 'hl') {
    ctx.fillStyle = tone(HLS[h.c]);
    for (const r of h.rects) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(r[0] - 1.5, r[1], r[2] - r[0] + 3, r[3] - r[1], 2) : ctx.rect(r[0] - 1.5, r[1], r[2] - r[0] + 3, r[3] - r[1]); ctx.fill(); }
    if (h.note) { const r = h.rects[0]; ctx.fillStyle = dark ? '#e8a15c' : '#a34a08'; ctx.beginPath(); ctx.arc(marginX(p.info), (r[1] + r[3]) / 2, 3, 0, 7); ctx.fill(); }
  }
  for (const s of mine) if (s.type === 'marker') drawStroke(ctx, s, 0, true);
  for (const s of mine) if (s.type === 'ink') drawStroke(ctx, s, 0, true);
}
const drawMarksAll = () => { sheet?.papers.forEach((p) => drawMarks(p)); showBookmarks(); };
const nib = (s, p) => (s.type === 'marker' ? s.w : s.w * (0.4 + 1.1 * p));
// Points are flat [x, y, pressure, ...]. Drawn as curves through midpoints so fast strokes stay round.
function drawStroke(ctx, s, from, end) {
  const q = s.pts, n = q.length / 3;
  ctx.strokeStyle = ctx.fillStyle = tone((s.type === 'marker' ? HLS : INKS)[s.c]);
  ctx.lineCap = ctx.lineJoin = 'round';
  if (n === 1) { if (end) { ctx.beginPath(); ctx.arc(q[0], q[1], nib(s, q[2]) / 2, 0, 7); ctx.fill(); } return; }
  const X = (i) => q[i * 3], Y = (i) => q[i * 3 + 1], P = (i) => q[i * 3 + 2];
  for (let i = Math.max(1, from); i < n; i++) {
    const last = i === n - 1;
    const ax = i === 1 ? X(0) : (X(i - 2) + X(i - 1)) / 2, ay = i === 1 ? Y(0) : (Y(i - 2) + Y(i - 1)) / 2;
    ctx.lineWidth = nib(s, P(i - 1)); ctx.beginPath(); ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo(X(i - 1), Y(i - 1), (X(i - 1) + X(i)) / 2, (Y(i - 1) + Y(i)) / 2);
    if (last && end) ctx.lineTo(X(i), Y(i));
    ctx.stroke();
  }
}
function hits(p, x, y, rad) {
  return viewsOn(p).filter((s) => {
    if (s.type === 'hl') return s.rects.some((r) => x >= r[0] - 2 && x <= r[2] + 2 && y >= r[1] && y <= r[3]);
    const q = s.pts, R = rad + s.w / 2;
    if (q.length === 3) return Math.hypot(q[0] - x, q[1] - y) < R + 1;
    for (let i = 3; i < q.length; i += 3) {
      const ax = q[i - 3], ay = q[i - 2], dx = q[i] - ax, dy = q[i + 1] - ay;
      const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      if (Math.hypot(ax + t * dx - x, ay + t * dy - y) < R) return true;
    }
    return false;
  }).map((v) => v.ref || v);
}

/* ---------- bookmarks ---------- */
// In a book they are kept with Steep's own record and sync with it. For a PDF they are kept with the PDF on this device.
const allBookmarks = () => (bk ? B.bookmarksOf(bk.book) : Object.entries(meta.bookmarks || {}).map(([n, m]) => ({ ...m, id: n, page: +n })).sort((a, b) => a.page - b.page));
function bookmarkOn(p) {
  if (!bk) return meta.bookmarks?.[p.n] && { id: p.n };
  const { c, k, words } = p.info, from = k === 0 ? -1 : words[0]?.s;
  return B.bookmarksOf(bk.book).find((m) => m.c === c && (words.length && m.start >= 0 ? m.start >= from && m.start < words.at(-1).e : m.k === k && m.start < 0));
}
function removeBookmark(m) {
  if (bk) { bk.book.bookmarks = { ...bk.book.bookmarks, [m.id]: { id: m.id, off: 1, u: Date.now() } }; keepBookmarks(); }
  else { delete meta.bookmarks[m.id]; keepMeta(); showBookmarks(); }
}
function keepBookmarks() {
  bk.touched = true; showBookmarks();
  B.saveBook(bk.book).then(() => syncSoon(6000), () => toast('The bookmark could not be saved. Free some space on the iPad.'));
}
function toggleBookmark(p) {
  if (!p || busy) return;
  const m = bookmarkOn(p); if (m) return removeBookmark(m);
  const now = Date.now(), text = p.info.words.slice(0, 16).map((w) => w.t).join(' ').replace(/[\u0000-\u001f]/g, '');
  if (!bk) { meta.bookmarks = { ...meta.bookmarks, [p.n]: { u: now, text } }; keepMeta(); return showBookmarks(); }
  const { c, k, words } = p.info, { b, w, p: part } = bk.layout.position(p.flow, c, k), id = `bm-${now}-${uid().slice(-5)}`;
  bk.book.bookmarks = { ...bk.book.bookmarks, [id]: { id, c, k, start: words[0]?.s ?? -1, b, w, p: part, text, chapterTitle: bk.layout.chapters[c].label, t: now, u: now } };
  keepBookmarks();
}
const inView = () => (stacked() ? sheet.papers.filter((p) => p.n === left) : sheet.papers);
function showBookmarks() {
  if (!sheet || !meta) return;
  for (const p of sheet.papers) {
    const on = !!bookmarkOn(p), was = p.querySelector('.ribbon');
    if (on && !was) p.append(el('div', { className: 'ribbon' })); else if (!on && was) was.remove();
  }
  const on = inView().some((p) => bookmarkOn(p)); $('#markBtn').setAttribute('aria-pressed', on); $('#markBtn').setAttribute('aria-label', on ? 'Remove bookmark' : 'Bookmark this page');
}
$('#markBtn').onclick = () => { const ps = inView(), on = ps.filter((p) => bookmarkOn(p)); if (on.length) on.forEach(toggleBookmark); else toggleBookmark(ps[0]); if (!$('#side').hidden) drawList(); };
function drawBookmarkList() {
  $('#side footer').hidden = true;
  $('#list').replaceChildren(...allBookmarks().map((m) => {
    const open = el('button', { onclick: async () => { $('#side').hidden = true; if (bk && !bk.layout.chapters[m.c]) return; go(bk ? bk.layout.page(m.c, m.start >= 0 ? await bk.layout.find(m.c, { off: m.start }) : m.k || 0) : m.page); } },
      el('span', { className: 'p', textContent: bk ? m.chapterTitle || `Chapter ${m.c + 1}` : `Page ${m.page}` }), el('span', { textContent: m.text ? `${m.text}…` : 'A page without text' }));
    const del = el('button', { className: 'icon', ariaLabel: 'Remove bookmark', innerHTML: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>', onclick: () => { removeBookmark(m); drawList(); } });
    return el('div', { className: 'bmRow' }, open, del);
  }));
  if (!$('#list').childElementCount) $('#list').append(el('p', { className: 'small', textContent: 'Tap the ribbon at the top, or the top right corner of a page, to bookmark it.' }));
}

/* ---------- carrying a highlight over to the next page ---------- */
// Holding the Pencil at the bottom right corner turns the page (or scrolls a PDF) beneath it, and the highlight goes on.
const HOLD = 650;
function corner(e) {
  const l = live, last = sheet.papers.at(-1), f = frame(); let near = false, zone = false;
  if (stacked()) {
    const more = sheet.box.y1 * zoom + oy > f.y + f.h + 4;
    near = more && e.clientY > f.y + f.h - 130; zone = more && e.clientY > f.y + f.h - 46;
  } else if (last.info.words.length && last.n < meta.pages && (!bk || bk.layout.at(last.n + 1).c === l.p.info.c)) {
    const r = last.getBoundingClientRect(), k = r.height / last.info.h, line = last.info.words.at(-1).r.at(-1), low = r.top + line[3] * k, tall = (line[3] - line[1]) * k;
    const edge = r.left + (bk ? B.PAGE.x + B.PAGE.col : Math.max(...last.info.words.map((w) => w.r.at(-1)[2]))) * (r.width / last.info.w);
    near = e.clientX > r.left && e.clientY > low - tall * 1.6;
    zone = (e.clientY > low + 4 && e.clientX > r.left + r.width / 2) || (e.clientX > edge + 6 && e.clientY > low - tall * 1.4);
  }
  if (l.wait) near = zone = false;
  const h = $('#holdHint'); h.hidden = !near; h.lastElementChild.textContent = stacked() ? 'Hold at the bottom to scroll on' : 'Hold at the corner to continue on the next page ›'; h.classList.toggle('on', zone);
  if (zone && !l.hold) l.hold = setTimeout(() => { l.hold = 0; if (live === l) carryOn(l, e.clientX, e.clientY); }, HOLD);
  else if (!zone && l.hold) { clearTimeout(l.hold); l.hold = 0; }
}
async function carryOn(l, x, y) {
  $('#holdHint').hidden = true;
  l.before = { q: l.q, b: l.b, left, oy }; l.wait = [x, y]; // the Pencil must move again before it chooses words on the new page
  if (stacked()) {
    const q = $('#zoomer'); q.style.transition = 'opacity .12s'; q.style.opacity = 0; await new Promise((ok) => setTimeout(ok, 130));
    if (live === l) { oy -= frame().h * 0.55; place(true); l.box = l.p.getBoundingClientRect(); }
    q.style.opacity = 1; setTimeout(() => (q.style.transition = ''), 140); return;
  }
  l.q = sheet.papers.at(-1); l.b = l.q.info.words.length - 1;
  await go(l.q.n + 1, false, false, true);
}
// Lifted without moving on the new page: the turn was not wanted, so go back and end where the Pencil was
function undoCarry(l) {
  if (!l.wait || !l.before) return; l.q = l.before.q; l.b = l.before.b;
  if (stacked()) { oy = l.before.oy; place(); } else go(l.before.left);
}
// The words of a PDF highlight, page by page
function partsOf(l) {
  let a = [l.p.n, l.a], b = [l.q.n, l.b]; if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) [a, b] = [b, a];
  const out = [];
  for (let n = a[0]; n <= b[0]; n++) { const w = pageInfo.get(n)?.words; if (w?.length) out.push({ page: n, a: n === a[0] ? a[1] : 0, b: n === b[0] ? b[1] : w.length - 1 }); }
  return out;
}
// A PDF highlight over several pages is kept as one piece per page, tied together by "g"
const kin = (h) => (h.g ? items.filter((i) => i.g === h.g).sort((a, b) => a.page - b.page) : [h]);
const kinText = (h) => kin(h).map((i) => i.text).join(' ');
function keepInPdf(l) {
  const parts = new Map(partsOf(l).map((x) => [x.page, [x.a, x.b]])), merged = new Set();
  // Joins highlights it touches, whole ones, and keeps their notes
  for (let grew = true; grew;) {
    grew = false;
    for (const i of items) {
      const r = i.type === 'hl' && !merged.has(i) && parts.get(i.page); if (!r || i.a > r[1] || i.b < r[0]) continue;
      for (const k of kin(i)) { merged.add(k); const q = parts.get(k.page); parts.set(k.page, q ? [Math.min(q[0], k.a), Math.max(q[1], k.b)] : [k.a, k.b]); }
      grew = true;
    }
  }
  const pages = [...parts.keys()].sort((a, b) => a - b), g = pages.length > 1 ? uid() : '', note = [...merged].map((m) => m.note).filter(Boolean).join('\n'), at = Date.now();
  edit(pages.map((page, n) => {
    const [a, b] = parts.get(page), w = pageInfo.get(page)?.words, old = [...merged].find((m) => m.page === page);
    return { id: uid(), type: 'hl', page, c: prefs.hl, note: n ? '' : note, at, ...(g && { g }), ...(w?.length ? span(w, a, b) : { a, b, text: old.text, rects: old.rects }) };
  }), [...merged]);
}

/* ---------- Pencil and fingers ---------- */
const stage = $('#stage');
let live = null;               // the Pencil stroke in progress
const fingers = new Map();
let gesture = null, penAt = 0;
// Stops Scribble from swallowing handwriting, and stops Safari's own zoom and text selection.
['touchstart', 'touchmove'].forEach((t) => stage.addEventListener(t, (e) => e.preventDefault(), { passive: false }));
['gesturestart', 'contextmenu', 'selectstart'].forEach((t) => $('#reader').addEventListener(t, (e) => { if (!e.target.closest?.('.pop')) e.preventDefault(); }));

function local(p, e) { const r = live?.box || p.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * p.info.w, ((e.clientY - r.top) / r.height) * p.info.h]; }
const paperAt = (x, y) => sheet?.papers.find((p) => { const r = p.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });

stage.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' && !$('#wordBox').hidden) hideWord(); // the Pencil goes straight on to the next word
  const popOpen = !$('#wordBox').hidden || !$('#noteBox').hidden || !$('#papers').hidden || !$('#side').hidden;
  if (popOpen) { closePops(); $('#side').hidden = true; return; }
  try { stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  if (e.pointerType === 'touch') return fingerDown(e);
  if (e.button > 0 || live) return;
  if (busy) return;
  glideStop(); clearTimeout(tapTimer); clearTimeout(holdTimer); penAt = performance.now(); gesture = null; fingers.forEach((f) => (f.dead = true));
  const p = paperAt(e.clientX, e.clientY); if (!p) return;
  live = { id: e.pointerId, p, box: p.getBoundingClientRect(), x0: e.clientX, y0: e.clientY, moved: false };
  const [x, y] = local(p, e), tool = e.buttons & 32 ? 'erase' : prefs.tool;
  live.tool = tool;
  if (tool === 'pen') { live.s = { id: uid(), type: 'ink', page: p.n, c: prefs.ink, w: WIDTHS[prefs.width], pts: [] }; addPoint(x, y, e.pressure || 0.3); }
  else if (tool === 'erase') { live.del = []; rub(x, y); }
  else {
    wordAt.near = false;
    const a = wordAt(p.info.words, x, y, true);
    if (a >= 0 && wordAt.near) { live.a = live.b = a; live.q = p; }
    else { live.s = { id: uid(), type: 'marker', page: p.n, c: prefs.hl, w: 12, pts: [] }; addPoint(x, y, 0.5); }
  }
});
function addPoint(x, y, pr) {
  x = clamp(x, 0, live.p.info.w); y = clamp(y, 0, live.p.info.h);
  const q = live.s.pts, n = q.length;
  if (n) {
    if (Math.hypot(q[n - 3] - x, q[n - 2] - y) < 0.35 / zoom) return;
    pr = q[n - 1] * 0.6 + pr * 0.4;
  }
  const r = (v) => Math.round(v * 100) / 100;
  q.push(r(x), r(y), r(pr));
}
function rub(x, y) {
  const h = [...new Set(hits(live.p, x, y, 5 / zoom).flatMap(kin))]; if (!h.length) return;
  live.del.push(...h); const ids = new Set(h.map((i) => i.id)); items = items.filter((i) => !ids.has(i.id)); drawMarksAll();
}
stage.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return fingerMove(e);
  if (!live || e.pointerId !== live.id) return;
  penAt = performance.now();
  if (Math.hypot(e.clientX - live.x0, e.clientY - live.y0) > 6) live.moved = true;
  let evs = e.getCoalescedEvents?.(); if (!evs?.length) evs = [e];
  const p = live.p, before = live.s ? live.s.pts.length / 3 : 0;
  for (const ev of evs) {
    const [x, y] = local(p, ev);
    if (live.s) addPoint(x, y, live.s.type === 'marker' ? 0.5 : ev.pressure || e.pressure || 0.3);
    else if (live.tool === 'erase') rub(x, y);
    else {
      if (live.wait) { if (Math.hypot(ev.clientX - live.wait[0], ev.clientY - live.wait[1]) < 28) continue; live.wait = null; }
      // A highlight can run on to the facing page, the next page of a PDF, or a page turned beneath it
      const ps = sheet.papers, ok = (q) => q && ps.includes(q) && q.info.words.length && (!bk || q.info.c === p.info.c);
      const over = [paperAt(ev.clientX, ev.clientY), live.q, p, ps[0]].find(ok); if (!over) continue;
      const box = over.getBoundingClientRect();
      live.q = over; live.b = over === p ? wordAt(p.info.words, x, y) : wordAt(over.info.words, ((ev.clientX - box.left) / box.width) * over.info.w, ((ev.clientY - box.top) / box.height) * over.info.h);
    }
  }
  if (live.s) {
    if (live.s.pts.length / 3 > before) { const ctx = p.marks.getContext('2d'); ctx.setTransform(p.unit, 0, 0, p.unit, 0, 0); drawStroke(ctx, live.s, before, false); }
  } else if (live.tool === 'hl' && live.moved && !live.raf) {
    live.raf = requestAnimationFrame(() => { if (!live) return; live.raf = 0; if (bk) { const t = { id: 'live', type: 'hl', ch: live.p.info.c, c: prefs.hl, L: reach(live) }; sheet.papers.forEach((p2) => drawMarks(p2, t)); return; } const parts = partsOf(live); sheet.papers.forEach((p2) => { const t = parts.find((x) => x.page === p2.n); drawMarks(p2, t && { type: 'hl', c: prefs.hl, ...span(p2.info.words, t.a, t.b) }); }); });
  }
  if (live.q && live.moved) corner(e);
});
const reach = (l) => { const a = l.p.info.words[l.a], b = l.q.info.words[l.b]; return { start: Math.min(a.s, b.s), end: Math.max(a.e, b.e) }; };
let lastInk = null;
function penUp(e) {
  if (!live || e.pointerId !== live.id) return;
  penAt = performance.now();
  const l = live; live = null; cancelAnimationFrame(l.raf); clearTimeout(l.hold); $('#holdHint').hidden = true; undoCarry(l);
  if (l.s) { if (bk) anchor(l); return edit([l.s], []); }
  if (l.tool === 'erase') { if (l.del.length) { undo.push({ add: [], del: l.del }); redo = []; if (bk) toSteep([], l.del); changed(); } return; }
  const r = l.p.getBoundingClientRect(), x = ((l.x0 - r.left) / r.width) * l.p.info.w, y = ((l.y0 - r.top) / r.height) * l.p.info.h;
  const on = !l.moved && highlightAt(l.p, x, y, l.x0, l.y0);
  if (on) { openNote(on, wordUnder(l.x0, l.y0)); return; }
  if (!l.moved) { const w = wordUnder(l.x0, l.y0); return w && lookupWord(l.p.info.words[w.i].t) ? showWord(w) : undefined; }
  if (bk) return keepInBook(l);
  keepInPdf(l);
}
// Handwriting in a book is tied to the nearest word. Strokes written together share one word, so letters never drift apart.
function anchor(l) {
  const s = l.s, { c, k, words } = l.p.info, now = performance.now(), near = lastInk && lastInk.n === l.p.n && now - lastInk.t < 2500 && Math.abs(lastInk.y - s.pts[1]) < 90 && Math.abs(lastInk.x - s.pts[0]) < 150;
  let w = near ? words.find((x) => x.s === lastInk.at) : null;
  if (!w) w = words[wordAt(words, s.pts[0], s.pts[1])] || null;
  s.ch = c; delete s.page; s.at = w ? w.s : null; if (!w) s.k = k;
  const xs = s.pts.filter((_, i) => i % 3 === 0), mid = (Math.min(...xs) + Math.max(...xs)) / 2;
  s.bx = near && s.at === lastInk.at ? lastInk.bx : mid < B.PAGE.x ? 'l' : mid > B.PAGE.x + B.PAGE.col ? 'r' : w ? 'w' : 'l';
  lastInk = { n: l.p.n, t: now, x: s.pts.at(-3), y: s.pts[1], at: s.at, bx: s.bx };
  const dy = w ? w.r[0][1] : 0, dx = sideAt(s.bx, w); s.pts = s.pts.map((v, i) => (i % 3 === 2 ? v : Math.round((v - (i % 3 ? dy : dx)) * 100) / 100));
}
function keepInBook(l) {
  let { start, end } = reach(l); const { c, full } = l.p.info, now = Date.now();
  const near = [...sheet.papers, l.p, l.q], first = near.some((p) => p.info.c === c && p.info.words[0]?.s === start), last = near.some((p) => p.info.c === c && p.info.words.at(-1)?.e === end);
  const blank = (a, b) => a <= b && !full.slice(a, b).trim();
  // Joins highlights it touches, and one that stopped at the page edge just before or after it
  const merged = items.filter((i) => { if (i.type !== 'hl' || i.ch !== c) return false; const L = (i.L ||= B.locate(full, i.src) || { start: -1, end: -1 }); return L.start >= 0 && ((L.start < end && L.end > start) || (first && blank(L.end, start)) || (last && blank(end, L.start))); });
  merged.forEach((m) => { start = Math.min(start, m.L.start); end = Math.max(end, m.L.end); });
  const note = merged.map((m) => m.note).filter(Boolean).join('\n'), id = `hl-${now}-${uid().slice(-5)}`;
  const src = { id, text: full.slice(start, end), prefix: full.slice(Math.max(0, start - 32), start), suffix: full.slice(end, end + 32), start, color: prefs.hl, createdAt: now, updatedAt: now, chapter: c, chapterTitle: bk.layout.chapters[c].label };
  edit([{ ...fromSteepHl(src), note, L: { start, end } }], merged);
}
stage.addEventListener('pointerup', (e) => (e.pointerType === 'touch' ? fingerUp(e) : penUp(e)));
stage.addEventListener('pointercancel', (e) => (e.pointerType === 'touch' ? fingerUp(e, true) : penUp(e)));

function fingerDown(e) {
  clearTimeout(holdTimer);
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now(), dead: !!live, stopped: glideStop(), v: [] });
  if (live) return;
  const f = [...fingers.values()].filter((v) => !v.dead);
  // Holding one finger on a word shows its meaning. A resting palm is wide, or comes with the Pencil, and is left alone.
  if (fingers.size === 1 && Math.max(e.width || 0, e.height || 0) < 60 && performance.now() - penAt > 1500) {
    const me = f[0]; holdTimer = setTimeout(() => { if (live || busy || me?.way || me?.pinched || me?.stopped || !fingers.has(e.pointerId)) return; const w = wordUnder(me.x, me.y); if (w && lookupWord(w.p.info.words[w.i].t)) { me.dead = true; showWord(w); } }, 450);
  }
  if (f.length === 2) gesture = { pinch: Math.hypot(f[0].x - f[1].x, f[0].y - f[1].y), mx: (f[0].x + f[1].x) / 2, my: (f[0].y + f[1].y) / 2 };
}
function fingerMove(e) {
  const f = fingers.get(e.pointerId); if (!f || f.dead) return;
  const dx = e.clientX - f.x, dy = e.clientY - f.y; f.x = e.clientX; f.y = e.clientY;
  if (live) return;
  const on = [...fingers.values()].filter((v) => !v.dead);
  if (gesture && on.length === 2) {
    const d = Math.hypot(on[0].x - on[1].x, on[0].y - on[1].y), mx = (on[0].x + on[1].x) / 2, my = (on[0].y + on[1].y) / 2;
    ox += mx - gesture.mx; oy += my - gesture.my;
    zoomTo((zoom * d) / (gesture.pinch || d), mx, my);
    Object.assign(gesture, { pinch: d, mx, my }); f.pinched = on[0].pinched = on[1].pinched = true;
  } else if (on.length === 1 && !f.pinched) {
    // A mostly straight drag stays straight, so the lines of text do not wander sideways
    const ax = Math.abs(f.x - f.x0), ay = Math.abs(f.y - f.y0);
    if (!f.way) { if (Math.hypot(ax, ay) < 8) return; f.way = ay > ax * 1.3 ? 'y' : ax > ay * 1.3 ? 'x' : 'both'; }
    const mx = f.way !== 'y' && wide() ? dx : 0, my = f.way !== 'x' && tall() ? dy : 0;
    f.v.push([performance.now(), mx, my]); if (f.v.length > 6) f.v.shift();
    if (mx || my) { ox += mx; oy += my; place(); }
  }
}
function fingerUp(e, cancelled) {
  clearTimeout(holdTimer);
  const f = fingers.get(e.pointerId); fingers.delete(e.pointerId);
  if (!f) return;
  if (f.pinched) { if (fingers.size === 0 || gesture) { gesture = null; if (zoom < 1.06) zoom = 1; else if (stacked() && Math.abs(zoom / sheet.fill - 1) < 0.05) zoom = sheet.fill; place(); keepZoom(); sharpen(); } return; }
  if (cancelled || f.dead || live || fingers.size) return;
  const dx = f.x - f.x0, dy = f.y - f.y0, dt = performance.now() - f.t;
  if (Math.hypot(dx, dy) < 9) {
    // A palm lifting just after writing must not turn the page.
    if (dt > 350 || f.stopped || busy || performance.now() - penAt < 900) return;
    if (tapTimer && Math.hypot(f.x - tapAt[0], f.y - tapAt[1]) < 45) { clearTimeout(tapTimer); tapTimer = 0; return doubleTap(f.x, f.y); }
    const p = paperAt(f.x, f.y);
    if (p) { const [x, y] = local(p, { clientX: f.x, clientY: f.y }), h = highlightAt(p, x, y, f.x, f.y); if (h) return openNote(h, wordUnder(f.x, f.y)); }
    const link = bk && document.elementsFromPoint(f.x, f.y).find((n) => n.closest?.('.flow'))?.closest('a');
    if (link?.dataset.goto) return follow(link.dataset.goto); if (link?.href) { window.open(link.href, '_blank', 'noopener'); return; }
    if (f.x > innerWidth - 84 && f.y < 84 + ($('#reader').classList.contains('bare') ? 0 : $('#top').offsetHeight)) return toggleBookmark(p || inView().at(-1));
    if (f.x < innerWidth * 0.1) advance(-1); else if (f.x > innerWidth * 0.9) advance(1);
    else { tapAt = [f.x, f.y]; tapTimer = setTimeout(() => { tapTimer = 0; if (meta) bare(!$('#reader').classList.contains('bare')); }, 280); }
    return;
  }
  if (f.way === 'x' && !wide()) { if (Math.abs(dx) > 45 && dt < 900) turn(dx < 0 ? 1 : -1); return; }
  // Let go while moving: glide on and slow down
  const v = f.v.filter((q) => performance.now() - q[0] < 90), ms = v.length > 1 ? performance.now() - v[0][0] : 0;
  if (ms > 8) { const sp = (k) => clamp(v.reduce((t, q) => t + q[k], 0) / ms, -2.6, 2.6), a = sp(1), b = sp(2); if (Math.hypot(a, b) > 0.15) glide(a, b); }
}
let tapTimer = 0, tapAt = [0, 0], holdTimer = 0;
stage.addEventListener('wheel', (e) => { e.preventDefault(); if (e.ctrlKey) { zoomTo(zoom * Math.exp(-e.deltaY / 120), e.clientX, e.clientY); keepZoom(); sharpen(); } else if (tall() || wide()) { ox -= e.deltaX; oy -= e.deltaY; place(); } }, { passive: false });
let returnTo = 0;
async function follow(to) {
  const c = bk.layout.links[to]; if (typeof c !== 'number') return;
  returnTo = left; await go(bk.layout.page(c, await bk.layout.find(c, { aid: to }))); $('#returnPill').textContent = `Back to page ${returnTo}`; $('#returnPill').hidden = returnTo === left;
}
$('#returnPill').onclick = () => { $('#returnPill').hidden = true; visit = 0; go(returnTo); };
async function openWord(x) {
  words.hide(); await openDoc(x.home); if (!meta) { $('#words').hidden = false; return; }
  const place = bk ? typeof x.c === 'number' && bk.layout.chapters[x.c] : x.page; if (!place) return;
  if (bk) bk.touched = true;
  visit = returnTo = left; const to = bk ? bk.layout.page(x.c, await bk.layout.find(x.c, { off: x.start })) : Math.min(x.page, meta.pages);
  await go(to); if (visible().includes(returnTo)) { visit = 0; return; }
  $('#returnPill').textContent = `Back to page ${returnTo}, where you were reading`; $('#returnPill').hidden = false;
}
const words = setupWords({ B, all, put, el, toast, hand, openAt: openWord, later: () => syncSoon(6000) });
const bare = (on) => $('#reader').classList.toggle('bare', on);
function refit() { if (bk) fitBook(); else go(left, true, true); }

/* ---------- toolbar ---------- */
function dots(box, set, chosen, pick) {
  box.replaceChildren(...Object.entries(set).map(([k, v]) => { const b = el('button', { className: 'dot', ariaLabel: k, ariaPressed: String(k === chosen), onclick: () => pick(k) }, el('i')); b.firstChild.style.background = tone(v); return b; }));
}
function drawTools() {
  document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === prefs.tool));
  const hl = prefs.tool === 'hl';
  dots($('#colours'), hl ? HLS : INKS, hl ? prefs.hl : prefs.ink, (k) => { prefs[hl ? 'hl' : 'ink'] = k; if (prefs.tool === 'erase') prefs.tool = 'pen'; savePrefs(); drawTools(); });
  const d = [5, 9, 14][prefs.width]; Object.assign($('#size i').style, { width: `${d}px`, height: `${d}px` });
  $('#undo').disabled = !undo.length; $('#redo').disabled = !redo.length;
  $('#spread').setAttribute('aria-pressed', prefs.two);
}
document.querySelectorAll('[data-tool]').forEach((b) => (b.onclick = () => { prefs.tool = b.dataset.tool; savePrefs(); drawTools(); }));
$('#size').onclick = () => { prefs.width = (prefs.width + 1) % 3; prefs.tool = 'pen'; savePrefs(); drawTools(); };
$('#undo').onclick = () => step(undo, redo, -1);
$('#redo').onclick = () => step(redo, undo, 1);
$('#back').onclick = closeDoc; $('#prev').onclick = () => turn(-1); $('#next').onclick = () => turn(1);
$('#seek').oninput = (e) => ($('#where').textContent = `${e.target.value} of ${meta.pages}`);
$('#seek').onchange = (e) => go(+e.target.value);
$('#spread').onclick = () => { prefs.two = !prefs.two; savePrefs(); drawTools(); if (prefs.two && innerWidth <= innerHeight) toast('Turn the iPad sideways to see two pages'); refit(); };

function setPaper(name) { prefs.paper = name; savePrefs(); applyPaper(); drawPapers(); drawTools(); go(left, true); }
function drawPapers() {
  $('#papers .grid').replaceChildren(...Object.entries(PAPERS).map(([k, [b, f]]) => { const n = el('button', { textContent: k, ariaPressed: String(prefs.paper === k), onclick: () => setPaper(k) }); n.style.background = b; n.style.color = f; return n; }));
  $('#custom').value = prefs.custom;
}
$('#custom').onchange = (e) => { prefs.custom = e.target.value; setPaper('custom'); };
$('#paperBtn').onclick = () => { const o = $('#papers').hidden; closePops(); $('#side').hidden = true; if (o) { drawPapers(); $('#papers').hidden = false; } };

/* ---------- notes ---------- */
let noted = null;
// word: the one that was tapped inside the highlight, offered for its meaning
function openNote(h, word) {
  closePops(); h = kin(h)[0]; noted = h;
  const look = lookupWord(kinText(h)) || (word ? lookupWord(word.p.info.words[word.i].t) : ''), m = $('#noteMeaning');
  m.hidden = !look; m.textContent = `Meaning of “${look}”`; m.onclick = () => { const at = word || { x: innerWidth / 2, y: innerHeight / 3 }; closePops(); showWord({ ...at, text: look }); };
  $('#noteBox blockquote').textContent = kinText(h); $('#noteBox textarea').value = h.note || '';
  dots($('#noteColours'), HLS, h.c, (c) => { const n = keepNote({ c }); if (n) openNote(n, word); });
  $('#noteBox').hidden = false;
}
function keepNote(more = {}) {
  if (!noted) return null;
  const n = { ...noted, note: $('#noteBox textarea').value.trim(), ...more }, old = noted; noted = null;
  if (n.note === (old.note || '') && n.c === old.c) return old;
  const rest = kin(old).filter((i) => i.id !== old.id);
  edit([n, ...rest.map((i) => ({ ...i, c: n.c }))], [old, ...rest]); return n;
}
function closePops() { hideWord(); keepNote(); $('#noteBox').hidden = true; $('#papers').hidden = true; document.activeElement?.blur?.(); }
$('#noteDone').onclick = closePops;
$('#noteCopy').onclick = () => copy(kinText(noted));
$('#noteAsk').onclick = () => ask(kinText(noted), aroundHighlight(noted), noted.ch ?? null, noted.page);

/* ---------- a word's meaning, copying, and asking Claude ---------- */
async function copy(text) {
  try { await navigator.clipboard.writeText(text.trim()); toast('Copied'); } catch { toast('Copying was blocked by the browser.'); }
}
// Lines either side of a passage, so that whoever explains it knows what is being talked about
const clip = (all, a, b) => all.filter((w) => w.e > a - 350 && w.s < b + 350).map((w) => w.t).join(' ');
function aroundHighlight(h) {
  if (bk) { const all = sheet.papers.find((p) => p.info.c === h.ch)?.info.all; return all && h.L?.start >= 0 ? clip(all, h.L.start, h.L.end) : ''; }
  const w = pageInfo.get(h.page)?.words; return w?.length ? w.slice(Math.max(0, h.a - 60), h.b + 60).map((x) => x.t).join(' ') : '';
}
function ask(text, around, ch, page) {
  const by = bk?.book.author ? ` by ${bk.book.author}` : '', place = bk ? bk.layout.chapters[ch]?.label : page ? `page ${page}` : '', word = lookupWord(text);
  const lines = [`I am reading "${meta.name}"${by}${place ? ` (${place})` : ''}.`,
    word ? `What does "${word}" mean here, and is there any background worth knowing?` : 'Help me go deeper into the passage below: what it means, its wider context, and anything I should know to understand it better.',
    'Please do not reveal anything that comes later in the book.', ''];
  if (!word) lines.push(`Passage: "${text.trim().slice(0, 2500)}"`);
  const short = lines.join('\n').trim(), full = around ? `${short}\n\nThe text around it: "${around}"` : short;
  // The question is copied as well, in case the app that opens does not fill it in
  navigator.clipboard?.writeText(full).catch(() => {});
  const q = [full, short].map(encodeURIComponent).find((x) => x.length < 7000);
  const win = window.open(`https://claude.ai/new${q ? `?q=${q}` : ''}`, '_blank'); if (win) win.opener = null;
  toast('Opening Claude. If the box is empty, paste: your question is copied.');
}
// The word under a finger or the Pencil
function wordUnder(x, y) {
  const p = paperAt(x, y); if (!p) return null;
  const r = p.getBoundingClientRect(), k = p.info.w / r.width, px = (x - r.left) * k, py = (y - r.top) * k, m = 5 * k;
  const i = p.info.words.findIndex((w) => w.r.some((q) => px >= q[0] - m && px <= q[2] + m && py >= q[1] - m && py <= q[3] + m));
  return i < 0 ? null : { p, i, x, y };
}
// The highlight at a point, or the one covering the word there: a tap at the edge of a line still counts
function highlightAt(p, x, y, cx, cy) {
  const hl = (a, b) => hits(p, a, b, 0).find((i) => i.type === 'hl'), direct = hl(x, y); if (direct) return direct;
  const w = wordUnder(cx, cy), q = w?.p === p && p.info.words[w.i].r[0]; return q ? hl((q[0] + q[2]) / 2, (q[1] + q[3]) / 2) : undefined;
}
let wordTicket = 0;
async function showWord(at) {
  closePops();
  const w = at.p?.info.words[at.i], text = at.text || lookupWord(w?.t); if (!text) return;
  const ticket = ++wordTicket, box = $('#wordBox'), body = $('#wordBody'), link = $('#wordLink');
  if (w) { const t = { type: 'hl', c: prefs.hl, ch: at.p.info.c, L: { start: w.s, end: w.e }, ...(!bk && span(at.p.info.words, at.i, at.i)), id: 'word' }; drawMarks(at.p, t); box.dataset.shown = 1; }
  $('#wordHead').textContent = text; body.textContent = 'Looking it up…'; link.hidden = true; $('#wordKept').hidden = true; box.hidden = false;
  const covered = w && hits(at.p, (w.r[0][0] + w.r[0][2]) / 2, (w.r[0][1] + w.r[0][3]) / 2, 0).some((i) => i.type === 'hl');
  $('#wordMark').hidden = !w || covered;
  $('#wordMark').onclick = () => { closePops(); const l = { p: at.p, q: at.p, a: at.i, b: at.i }; if (bk) keepInBook(l); else keepInPdf(l); };
  $('#wordCopy').onclick = () => copy(text);
  $('#wordAsk').onclick = () => ask(text, !w ? '' : bk ? clip(at.p.info.all, w.s, w.e) : at.p.info.words.slice(Math.max(0, at.i - 60), at.i + 60).map((x) => x.t).join(' '), at.p?.info.c ?? null, at.p?.n);
  const put = () => {
    const rects = w ? at.p.getBoundingClientRect() : null, k = rects ? rects.height / at.p.info.h : 1, top = w ? rects.top + w.r[0][1] * k : at.y, low = w ? rects.top + w.r[0][3] * k : at.y, h = box.offsetHeight;
    box.style.left = `${clamp(at.x - box.offsetWidth / 2, 8, innerWidth - box.offsetWidth - 8)}px`;
    box.style.top = `${low + 10 + h < innerHeight - 8 ? low + 10 : Math.max(8, top - h - 10)}px`;
  };
  put();
  let found = null, problem = '';
  try { found = await findMeaning(text, bk?.book.lang || ''); if (!found) problem = isName(text) ? 'No meaning found. This may be a name: try Ask Claude.' : 'No meaning found for this word. Try Ask Claude.'; }
  catch { problem = navigator.onLine ? 'The dictionary did not answer. Try again in a moment.' : 'Looking up words needs the internet.'; }
  if (ticket !== wordTicket) return;
  if (!found) body.textContent = problem;
  else {
    $('#wordHead').textContent = found.path.join(' → '); link.href = found.url; link.hidden = false;
    body.replaceChildren(...(found.text ? [found.text] : found.found.groups.slice(0, 3).flatMap((g) => [el('div', { className: 'part', textContent: g.part }), el('ol', {}, ...g.senses.slice(0, 3).map((d) => el('li', { textContent: d.text })))])));
  }
  if (found) keepWord(text, found, at);
  put();
}
// Kept for later in My words. The card says so, and lets it go again.
function keepWord(text, found, at) {
  const home = bk ? bk.book : meta, w = at.p?.info.words[at.i], all = bk ? at.p?.info.all : at.p?.info.words, i = w ? (bk ? all.findIndex((x) => x.s === w.s) : at.i) : -1;
  const s = i < 0 ? '' : sentence(all, i), c = at.p?.info.c, had = home.words?.[`w:${found.path.at(-1).toLowerCase()}`];
  const id = window.SteepBooks.keepWord(home, text, found, bk ? { s, ...(w && { c, start: w.s, place: bk.layout.chapters[c].label }) } : { s, page: at.p?.n || left, place: `Page ${at.p?.n || left}` });
  const save = () => { if (bk) { bk.touched = true; B.saveBook(bk.book).then(() => syncSoon(6000), () => {}); } else keepMeta(); };
  save(); const b = $('#wordKept'); b.hidden = false; b.disabled = false; b.textContent = 'Kept in My words · Undo';
  b.onclick = () => { const now = Date.now(); home.words = { ...home.words, [id]: had && !had.off ? { ...had, u: now } : { id, off: 1, u: now } }; save(); b.textContent = 'Not kept'; b.disabled = true; };
}
function hideWord() { const b = $('#wordBox'); if (b.hidden) return; wordTicket++; b.hidden = true; if (b.dataset.shown) { delete b.dataset.shown; drawMarksAll(); } }
$('#wordClose').onclick = hideWord;
$('#noteDelete').onclick = () => { const h = noted; const all = kin(h); noted = null; closePops(); edit([], all); };

const sorted = () => items.filter((i) => i.type === 'hl').sort(bk ? (a, b) => (a.ch ?? 1e9) - (b.ch ?? 1e9) || (a.src.start || 0) - (b.src.start || 0) : (a, b) => a.page - b.page || a.a - b.a).filter((h) => kin(h)[0].id === h.id);
let tab = 'marks';
document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; drawList(); }));
$('#smaller').onclick = () => resize(-1); $('#larger').onclick = () => resize(1);
const inkPages = () => [...new Set(items.filter((i) => i.type !== 'hl').map((i) => i.page))].sort((a, b) => a - b);
const jump = async (i) => { if (typeof i.ch !== 'number') return toast('These words were not found in this copy of the book'); $('#side').hidden = true; const p = await pageOf(i); if (!visible().includes(p)) await go(p); if (i.type === 'hl') { const now = items.find((x) => x.id === i.id); if (now) openNote(now); } };
/* Notes on their own: what you wrote first, then the passage it was written on, with the text around it */
const withNotes = () => sorted().filter((h) => h.note);
const contexts = new Map(); let notesTicket = 0;
async function contextOf(h) {
  const had = contexts.get(h.id); if (had?.text === h.text) return had;
  const parts = kin(h), last = parts.at(-1); let out = { before: '', after: '' };
  if (!bk) {
    const [p, q] = await Promise.all([info(h.page), info(last.page)]); await Promise.all([p.ready, q.ready]);
    if (p.words[h.a] && q.words[last.b]) out = { before: around(p.words, h.a, h.a).before, after: around(q.words, last.b, last.b).after };
  } else if (typeof h.ch === 'number') {
    const { text, words } = await bk.layout.prepare(h.ch), L = B.locate(text, h.src);
    const a = L ? words.findIndex((w) => w.e > L.start) : -1; let b = words.length - 1; while (L && b >= 0 && words[b].s >= L.end) b--;
    if (a >= 0 && b >= a) out = around(words, a, b);
  }
  out.text = h.text; contexts.set(h.id, out); return out;
}
let landed = 0;
async function openMark(h) {
  const from = left, chained = !$('#returnPill').hidden && landed === left;
  if (bk) await jump(h); else { $('#side').hidden = true; if (!visible().includes(h.page)) await go(h.page); reveal(h.page, h.rects[0][1]); openNote(items.find((i) => i.id === h.id)); }
  if (left === from) return;
  if (!chained) returnTo = from; landed = left;
  $('#returnPill').textContent = `Back to page ${returnTo}`; $('#returnPill').hidden = returnTo === left;
}
async function drawNotes() {
  const ticket = ++notesTicket, rows = withNotes(), book = meta.id;
  $('#side footer').hidden = !rows.length; $('#mdShare').disabled = $('#mdCopy').disabled = false;
  const slots = rows.map((h) => {
    const q = el('span', { className: 'ctx', hidden: !!h.src?.bare }, el('mark', { textContent: kinText(h) })); q.style.setProperty('--c', tone(HLS[h.c]));
    return { h, q, b: el('button', { onclick: () => openMark(h) }, el('span', { className: 'p', textContent: bk ? bk.layout.chapters[h.ch]?.label || 'From Kindle' : `Page ${h.page}` }), el('span', { className: 'note', textContent: h.note }), q) };
  });
  $('#list').replaceChildren(...slots.map((s) => s.b));
  if (!rows.length) $('#list').append(el('p', { className: 'small', textContent: 'No notes yet. Tap a highlight and write one. It will be listed here with its passage.' }));
  for (const { h, q } of slots) {
    const x = await contextOf(h).catch(() => null); if (ticket !== notesTicket || meta?.id !== book) return;
    if (x?.before) q.prepend(x.before + ' '); if (x?.after) q.append(' ' + x.after);
  }
}
async function notesText() {
  const out = [`# Notes: ${meta.name}`, '']; if (bk?.book.author) out.push(bk.book.author, ''); let place = '';
  for (const h of withNotes()) {
    const x = await contextOf(h).catch(() => null), at = bk ? bk.layout.chapters[h.ch]?.label || 'From Kindle' : `Page ${h.page}`;
    if (at !== place) out.push(`## ${place = at}`, '');
    out.push(h.note, ''); if (!h.src?.bare) out.push(`> ${[x?.before, `**${kinText(h).trim().replace(/\s+/g, ' ')}**`, x?.after].filter(Boolean).join(' ')}`, '');
  }
  return out.join('\n');
}
function drawBookList() {
  const l = bk.layout, contents = tab === 'contents', here = sheet?.papers[0]?.info.c;
  $('#side footer').hidden = contents;
  if (contents) {
    $('#list').replaceChildren(...l.contents.map((t) => { const b = el('button', { textContent: t.title, onclick: async () => { $('#side').hidden = true; go(l.page(t.c, t.aid ? await l.find(t.c, { aid: t.aid }) : 0)); } }); b.style.paddingLeft = `${Math.min(t.depth, 4) * 18}px`; if (t.c === here) b.style.fontWeight = 600; return b; }));
    return;
  }
  const rows = sorted().map((i) => ({ i, ch: i.ch ?? 1e9 }));
  [...new Set(items.filter((i) => i.type !== 'hl').map((i) => i.ch))].forEach((ch) => rows.push({ i: items.filter((i) => i.type !== 'hl' && i.ch === ch).sort((a, b) => a.at - b.at)[0], ch, ink: 1 }));
  rows.sort((a, b) => a.ch - b.ch || (a.ink || 0) - (b.ink || 0));
  $('#list').replaceChildren(...rows.map(({ i, ch, ink: inked }) => {
    const b = el('button', { onclick: () => jump(i) }, el('span', { className: 'p', textContent: l.chapters[ch]?.label || 'From Kindle' }));
    if (inked) b.append(el('span', { textContent: 'Handwriting in this chapter' }));
    else { const q = el('span', { className: 'q', textContent: i.text }); q.style.setProperty('--c', tone(HLS[i.c])); b.append(q); if (i.note) b.append(el('span', { className: 'n', textContent: i.note })); }
    return b;
  }));
  if (!rows.length) $('#list').append(el('p', { className: 'small', textContent: 'Choose the highlighter and draw across a line. Highlights made in Steep appear here too.' }));
  $('#mdShare').disabled = $('#mdCopy').disabled = !rows.length && !allBookmarks().length;
}
function drawList() {
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === tab));
  const n = withNotes().length, onNotes = tab === 'notes'; notesTicket++;
  $('[data-tab=notes]').textContent = n ? `Notes ${n}` : 'Notes'; $('#mdShare').textContent = onNotes ? 'Export notes (.md)' : 'Export highlights (.md)'; if (!bk) $('#pdfOut').hidden = onNotes;
  if (onNotes) return drawNotes();
  if (tab === 'bookmarks') return drawBookmarkList();
  if (bk) return drawBookList();
  $('#side footer').hidden = false;
  const rows = [...sorted().map((h) => ({ page: h.page, h })), ...inkPages().map((page) => ({ page }))].sort((a, b) => a.page - b.page || !a.h - !b.h);
  $('#list').replaceChildren(...rows.map(({ page, h }) => {
    const b = el('button', { onclick: async () => { $('#side').hidden = true; if (!visible().includes(page)) await go(page); const i = h || items.find((k) => k.type !== 'hl' && k.page === page); if (i) reveal(page, i.rects ? i.rects[0][1] : i.pts[1]); if (h) openNote(items.find((i) => i.id === h.id)); } }, el('span', { className: 'p', textContent: `Page ${page}` }));
    if (h) { const q = el('span', { className: 'q', textContent: kinText(h) }); q.style.setProperty('--c', tone(HLS[h.c])); b.append(q); if (h.note) b.append(el('span', { className: 'n', textContent: h.note })); }
    else b.append(el('span', { textContent: 'Handwriting' }));
    return b;
  }));
  if (!rows.length) $('#list').append(el('p', { className: 'small', textContent: 'Choose the highlighter and draw across a line. The words appear here, ready to export.' }));
  $('#mdShare').disabled = $('#mdCopy').disabled = !rows.length && !allBookmarks().length; $('#pdfOut').disabled = !rows.length;
}
$('#sideBtn').onclick = () => { const o = $('#side').hidden; closePops(); $('#side').hidden = !o; if (o) drawList(); };
$('#sideClose').onclick = () => ($('#side').hidden = true);

/* ---------- export ---------- */
function markdown() {
  if (bk) {
    const out = [`# ${meta.name}`, ''], l = bk.layout; if (bk.book.author) out.push(bk.book.author, '');
    const inks = new Set(items.filter((i) => i.type !== 'hl').map((i) => i.ch)), all = sorted();
    for (const ch of [...new Set([...all.map((i) => i.ch ?? 1e9), ...inks])].sort((a, b) => a - b)) {
      out.push(`## ${l.chapters[ch]?.label || 'From Kindle'}`, '');
      for (const h of all.filter((i) => (i.ch ?? 1e9) === ch)) { out.push(h.text.trim().split(/\n+/).map((t) => `> ${t.trim()}`).join('\n'), ''); if (h.note) out.push(h.note, ''); }
      if (inks.has(ch)) out.push('*Handwriting in this chapter.*', '');
    }
    return out.concat(savedPages()).join('\n');
  }
  const out = [`# ${meta.name}`, ''], inks = new Set(inkPages());
  for (const p of [...new Set([...sorted().map((i) => i.page), ...inks])].sort((a, b) => a - b)) {
    out.push(`## Page ${p}`, '');
    for (const h of sorted().filter((i) => i.page === p)) { out.push(`> ${kinText(h)}`, ''); if (h.note) out.push(h.note, ''); }
    if (inks.has(p)) out.push('*Handwriting on this page (see the marked PDF).*', '');
  }
  return out.concat(savedPages()).join('\n');
}
function savedPages() {
  const all = allBookmarks(); if (!all.length) return [];
  return ['## Bookmarks', '', ...all.map((m) => `- **${bk ? m.chapterTitle || `Chapter ${m.c + 1}` : `Page ${m.page}`}**: ${m.text || 'a page without text'}…`), ''];
}
const fileName = (s) => s.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';
async function hand(file) {
  if (navigator.maxTouchPoints > 1 && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = el('a', { href: URL.createObjectURL(file), download: file.name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const exported = () => (tab === 'notes' ? notesText() : markdown());
$('#mdShare').onclick = async () => hand(new File([await exported()], `${fileName(meta.name)}${tab === 'notes' ? ' - notes' : ''}.md`, { type: 'text/markdown' }));
$('#mdCopy').onclick = async () => { try { await navigator.clipboard.writeText(await exported()); toast('Copied. Paste it into your notes.'); } catch { toast('Copying was blocked. Use Export instead.'); } };
const script = (src, name) => (window[name] ? Promise.resolve() : new Promise((ok, no) => document.head.append(el('script', { src, onload: ok, onerror: no }))));

async function markedPdf() {
  await script('./vendor/pdf-lib.min.js', 'PDFLib');
  const L = window.PDFLib, doc = await L.PDFDocument.load((await get('files', meta.id)).data);
  const col = (h) => L.rgb(...rgb(h).map((v) => v / 255));
  for (const n of new Set(items.map((i) => i.page))) {
    const page = doc.getPage(n - 1), pi = await info(n), vp = pi.vp, pt = (x, y) => vp.convertToPdfPoint(x, y);
    await pi.ready;
    const mine = items.filter((i) => i.page === n), notes = [];
    for (const h of mine.filter((i) => i.type === 'hl')) {
      for (const r of h.rects) {
        const [ax, ay] = pt(r[0] - 1.5, r[1]), [bx, by] = pt(r[2] + 1.5, r[3]);
        page.drawRectangle({ x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay), color: col(HLS[h.c][0]), blendMode: L.BlendMode.Multiply });
      }
      if (h.note) {
        const [x, y] = pt(Math.max(2, marginX(pi) - 14), h.rects[0][1]);
        notes.push(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [x, y - 18, x + 18, y], Contents: L.PDFHexString.fromText(h.note), Name: 'Comment', F: 4, C: [1, 0.85, 0.4] })));
      }
    }
    for (const s of mine.filter((i) => i.type !== 'hl').sort((a) => (a.type === 'marker' ? -1 : 1))) {
      const q = s.pts, k = q.length / 3, P = (i) => pt(q[i * 3], q[i * 3 + 1]), mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const ops = [L.pushGraphicsState(), L.setLineCap(L.LineCapStyle.Round), L.setLineJoin(L.LineJoinStyle.Round), L.setStrokingColor(col((s.type === 'marker' ? HLS : INKS)[s.c][0]))];
      if (s.type === 'marker') ops.splice(1, 0, L.setGraphicsState(page.node.newExtGState('GS', doc.context.obj({ Type: 'ExtGState', BM: 'Multiply' }))));
      if (k === 1) ops.push(L.setLineWidth(nib(s, q[2])), L.moveTo(...P(0)), L.lineTo(...P(0)), L.stroke());
      for (let i = 1; i < k; i++) {
        const c = P(i - 1), a = i === 1 ? c : mid(P(i - 2), c), b = i === k - 1 ? P(i) : mid(c, P(i)), t = (e) => [e[0] + (2 / 3) * (c[0] - e[0]), e[1] + (2 / 3) * (c[1] - e[1])];
        ops.push(L.setLineWidth(nib(s, q[i * 3 - 1])), L.moveTo(...a), L.appendBezierCurve(...t(a), ...t(b), ...b), L.stroke());
      }
      ops.push(L.popGraphicsState()); page.pushOperators(...ops);
    }
    notes.forEach((r) => page.node.addAnnot(r));
  }
  return new File([await doc.save()], `${fileName(meta.name)} (marked).pdf`, { type: 'application/pdf' });
}
$('#pdfOut').onclick = async () => { toast('Preparing the marked PDF…'); try { await hand(await markedPdf()); $('#toast').hidden = true; } catch (e) { console.error(e); toast('This PDF could not be exported. It may be locked by its author.'); } };

$('#backup').onclick = async () => {
  toast('Preparing the backup…');
  try {
    await script('./vendor/fflate.js', 'fflate');
    const [docs, files, marks] = await Promise.all([all('docs'), all('files'), all('marks')]), z = {};
    z['steep-pencil.json'] = window.fflate.strToU8(JSON.stringify({ version: 1, docs, marks }));
    files.forEach((f) => (z[`pdf/${f.id}.pdf`] = [new Uint8Array(f.data), { level: 0 }]));
    await hand(new File([window.fflate.zipSync(z)], `Steep Pencil backup ${new Date().toLocaleDateString('en-CA')}.zip`, { type: 'application/zip' }));
    $('#toast').hidden = true;
  } catch (e) { console.error(e); toast('The backup could not be made.'); }
};
$('#restore').onclick = () => $('#restoreFile').click();
$('#restoreFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    await script('./vendor/fflate.js', 'fflate');
    const z = window.fflate.unzipSync(new Uint8Array(await f.arrayBuffer())), b = JSON.parse(window.fflate.strFromU8(z['steep-pencil.json']));
    for (const d of b.docs) {
      const file = z[`pdf/${d.id}.pdf`]; if (!file) continue;
      const m = b.marks.find((k) => k.id === d.id), mine = await get('marks', d.id), had = await get('docs', d.id);
      await tx(['docs', 'files', 'marks'], 'readwrite', (t) => {
        if (!had) { t.objectStore('docs').put(d); t.objectStore('files').put({ id: d.id, data: file.slice().buffer }); }
        if (m && (!mine || mine.updated < m.updated)) t.objectStore('marks').put(m); // never replace newer marks
      });
    }
    for (const m of b.marks) if (/^bk-/.test(m.id)) { const mine = await get('marks', m.id); if (!mine || mine.updated < m.updated) await put('marks', m); }
    await drawShelf(); toast('Backup restored');
  } catch (err) { console.error(err); toast('That file is not a Steep Pencil backup.'); }
};

/* ---------- start ---------- */
$('#add').onclick = () => $('#file').click();
$('#file').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addFiles(f); };
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); const f = [...e.dataTransfer.files]; if (f.length && !meta) addFiles(f); });
addEventListener('keydown', (e) => {
  if (!meta || e.target.matches('textarea, input')) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return e.shiftKey ? step(redo, undo, 1) : step(undo, redo, -1); }
  if (e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); advance(1); } else if (e.key === 'ArrowUp') advance(-1); else if (e.key === 'ArrowRight') turn(1); else if (e.key === 'ArrowLeft') turn(-1); else if (e.key === 'Escape') { closePops(); $('#side').hidden = true; }
});
let sizeTimer, lastW = innerWidth;
addEventListener('resize', () => { if (!meta || (innerWidth === lastW && document.activeElement?.matches('textarea'))) return; lastW = innerWidth; clearTimeout(sizeTimer); sizeTimer = setTimeout(() => { if (meta) { dropUnused(); refit(); } }, 200); });
function dropUnused() { for (const [k, c] of rendered) if (!c.isConnected) { c.width = c.height = 0; rendered.delete(k); } }

applyPaper();
const asked = /^#book=(bk-[a-z0-9]+)$/.exec(location.hash);
if (asked) { fromSteep = true; history.replaceState(null, '', location.pathname); openDoc(asked[1]); }
if (location.hash === '#words') { history.replaceState(null, '', location.pathname); words.open(); }
drawShelf().then(() => { if (!asked) syncSoon(800); }, () => toast('This browser is blocking storage, so PDFs cannot be kept here.'));
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // Steep's own service worker keeps the files it sees, so touching each once makes this page work offline.
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  navigator.serviceWorker.ready.then(() => setTimeout(() => ['./pencil.html', './pencil.js', './pencil-book.js', './pencil-sync.js', './pencil-words.js', './pencil-mywords.js', './books-core.js', './vendor/pdfjs/pdf.min.mjs', './vendor/pdfjs/pdf.worker.min.mjs', './vendor/pdf-lib.min.js', './vendor/fflate.js'].forEach((u) => fetch(u).catch(() => {})), 1500));
}
