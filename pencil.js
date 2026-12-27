// Steep Pencil: read PDFs and Steep's EPUB books with Apple Pencil. PDFs, their marks and all handwriting are stored in
// this browser (IndexedDB "steep_pencil"). Highlights in EPUB books go into Steep's own shelf, see pencil-book.js.
import * as pdfjs from './vendor/pdfjs/pdf.min.mjs';
import * as B from './pencil-book.js';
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
    const n = (by.get(d.id) || []).filter((m) => m.type === 'hl').length;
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
  $('#backup').hidden = !docs.length && !marks.length;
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
    await go(meta.page);
  } catch (e) { console.error(e); toast(e.plain || 'This file could not be opened.'); }
}
function enter() {
  $('#shelf').hidden = true; $('#reader').hidden = false; $('#toast').hidden = true;
  $('#title').textContent = meta.name; $('#seek').max = meta.pages; $('#pdfOut').hidden = $('#textRow').hidden = false;
  $(bk ? '#pdfOut' : '#textRow').hidden = true; $('#tabs').hidden = !bk; $('#returnPill').hidden = true; tab = 'marks';
  zoom = 1; bare(false); drawTools();
}
async function openBook(id) {
  const [book, row, k] = await Promise.all([B.getBook(id), B.getFile(id), get('marks', id)]);
  if (!book || !row || row.hash !== book.file.hash) throw Object.assign(new Error('No file'), { plain: 'This book is not on this device yet. Open it once in Steep to download it, then come back.' });
  toast('Setting the pages…');
  const layout = new B.BookLayout(book, row, $('#measure'));
  if (/[\u0900-\u097f]/.test(layout.chapters.map((c) => c.html.slice(0, 3000)).join(''))) await Promise.all([400, 700].map((w) => document.fonts.load(`${w} 16px "Steep Devanagari Serif"`, 'अ').catch(() => {})));
  layout.setSize(B.SIZES[prefs.size]);
  await layout.count((f) => toast(`Setting the pages… ${Math.round(f * 100)}%`));
  bk = { book, layout }; pdf = null; undo = []; redo = []; pageInfo.clear();
  items = (k ? k.items : []).concat((book.highlights || []).map(fromSteepHl));
  meta = { id, name: book.title, pages: layout.pages, page: 0 };
  const pos = book.pos; let n = 1;
  if (pos && layout.chapters[pos.c]) n = layout.page(pos.c, await layout.find(pos.c, pos));
  enter(); await go(n);
}
// A highlight from Steep's shelf, in the shape the drawing code uses. "src" stays Steep's own record.
const fromSteepHl = (h) => ({ id: h.id, type: 'hl', ch: h.chapter, c: HLS[h.color] ? h.color : 'yellow', note: h.note || '', text: h.text, src: h });
async function resize(d) {
  const i = clamp(prefs.size + d, 0, B.SIZES.length - 1); if (i === prefs.size) return;
  prefs.size = i; savePrefs(); const p = sheet.papers[0], { c } = p.info, w = p.info.words[0], l = bk.layout;
  toast('Setting the pages…'); l.setSize(B.SIZES[i]); await l.count();
  meta.pages = l.pages; $('#seek').max = l.pages; pageInfo.clear(); $('#returnPill').hidden = true;
  await go(l.page(c, w ? await l.find(c, { off: w.s }) : 0), true); $('#toast').hidden = true;
}
async function closeDoc() {
  closePops(); await saveNow(); await flushPos(); showing++;
  sheet?.remove(); sheet = null; dropRendered(); pdf?.destroy(); pdf = null; bk?.layout.destroy(); const id = meta.id, book = bk; bk = null; meta = null;
  if (book && fromSteep) { location.href = `./#read=${id}`; return; }
  $('#reader').hidden = true; $('#shelf').hidden = false; $('#side').hidden = true;
  drawShelf();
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
  for (const d of hls(del)) if (!kept.has(d.id)) { b.highlights = b.highlights.filter((h) => h.id !== d.id); b.removed = { ...b.removed, [d.id]: 1 }; }
  for (const a of hls(add)) {
    if (b.removed?.[a.id]) a.id = `hl-${now}-${uid().slice(-5)}`; // Steep never brings back a removed id, so undo gives it a new one
    const h = { ...a.src, id: a.id, color: a.c, updatedAt: now };
    if ((h.note || '') !== a.note) { if (a.note) h.note = a.note; else delete h.note; h.noteUpdatedAt = now; }
    a.src = h; const at = b.highlights.findIndex((x) => x.id === a.id);
    b.highlights = at < 0 ? b.highlights.concat(h) : b.highlights.map((x) => (x.id === a.id ? h : x));
  }
  B.saveBook(b).catch(() => toast('Your last highlight could not be saved. Free some space on the iPad.'));
}
let posTimer = 0;
function rememberPos() {
  const p = sheet.papers[0]; if (!p.flow) return;
  bk.book.pos = bk.layout.position(p.flow, p.info.c, p.info.k);
  clearTimeout(posTimer); posTimer = setTimeout(flushPos, 800);
}
async function flushPos() { if (!posTimer || !bk) return; clearTimeout(posTimer); posTimer = 0; await B.saveBook(bk.book).catch(() => {}); }
async function step(from, to, dir) {
  const op = from.pop(); if (!op) return;
  to.push(op);
  if (dir < 0) edit(op.del, op.add, false); else edit(op.add, op.del, false);
  const p = await pageOf(op.add[0] || op.del[0]);
  if (!visible().includes(p)) go(p);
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
    const at = bk.layout.at(n), i = { ...at, w: B.PAGE.w, h: B.PAGE.h, words: [], full: (await bk.layout.prepare(at.c)).text, ready: Promise.resolve() };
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
  for (const [k, old] of rendered) { if (rendered.size <= 6) break; if (!old.isConnected) { old.width = old.height = 0; rendered.delete(k); } }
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
function frame() {
  const on = !$('#reader').classList.contains('bare');
  const t = on ? $('#top').offsetHeight : 0, b = on ? $('#bottom').offsetHeight : 0;
  return { x: 6, y: t + 6, w: innerWidth - 12, h: innerHeight - t - b - 12 };
}
async function go(n, keep) {
  const spread = two();
  left = clamp(Math.round(n), 1, meta.pages);
  if (spread) left -= (left - 1) % 2;
  const my = ++showing, ns = visible();
  $('#seek').value = left;
  $('#where').textContent = `${ns.join('–')} of ${meta.pages}`;
  $('#prev').disabled = left <= 1; $('#next').disabled = ns[ns.length - 1] >= meta.pages;
  const moved = meta.page !== left;
  if (moved) { meta.page = left; if (!bk) put('docs', meta).catch(() => {}); }

  const infos = await Promise.all(ns.map(info));
  if (my !== showing) return;
  const f = frame(), gap = 4;
  const W = infos.reduce((s, i) => s + i.w, 0), H = Math.max(...infos.map((i) => i.h));
  const s = Math.min((f.w - gap * (ns.length - 1)) / W, f.h / H);
  const cw = W * s + gap * (ns.length - 1);
  const next = el('div', { className: 'sheet' });
  let x = f.x + (f.w - cw) / 2;
  const cap = 12e6 / ns.length;
  const papers = infos.map((i, k) => {
    const w = i.w * s, h = i.h * s;
    const div = el('div', { className: 'paper' });
    Object.assign(div.style, { left: `${x}px`, top: `${f.y + (f.h - h) / 2}px`, width: `${w}px`, height: `${h}px` });
    x += w + gap;
    const dens = Math.min(devicePixelRatio * Math.max(1, zoom), Math.sqrt(cap / (w * h)));
    const markDens = Math.min(dens, Math.sqrt(cap / 1.5 / (w * h)));
    const marks = el('canvas', { className: 'marks', width: Math.round(w * markDens), height: Math.round(h * markDens) });
    return Object.assign(div, { n: ns[k], info: i, marks, px: Math.round(w * dens), unit: (w * markDens) / i.w });
  });
  const canv = await Promise.all(papers.map((p) => (bk ? bk.layout.flow(p.info.c) : render(p.n, p.px))));
  if (my !== showing) return;
  papers.forEach((p, k) => {
    if (!bk) return p.append(canv[k], p.marks);
    const leaf = el('div', { className: 'leaf' }, canv[k]); leaf.style.transform = `scale(${s})`;
    canv[k].style.transform = `translateX(${-p.info.k * B.PAGE.w}px)`; p.flow = canv[k]; p.append(leaf, p.marks);
  });
  next.papers = papers; next.append(...papers);
  const old = sheet; sheet = next;
  $('#zoomer').append(next);
  if (bk) {
    for (const p of papers) p.info.words = await bk.layout.words(p.flow, p.info.c, p.info.k);
    if (B.BookLayout.pagesIn(papers[0].flow) !== bk.layout.counts[papers[0].info.c] && !bk.layout.distrust) recount(papers[0].info);
    if (moved && sheet === next) rememberPos();
  }
  papers.forEach((p) => { drawMarks(p); p.info.ready.then(() => { if (sheet === next && !live) drawMarks(p); }); });
  if (old && !keep) {
    next.style.opacity = 0; next.getBoundingClientRect(); next.style.opacity = 1;
    if (zoom > 1) oy = 0;
    setTimeout(() => discard(old), 300);
  } else if (old) discard(old);
  place();
  // Get the next page ready so that turning is immediate.
  const ahead = ns[ns.length - 1] + 1;
  if (!keep) setTimeout(() => { if (my !== showing || ahead > meta?.pages) return; if (bk) info(ahead); else if (pdf) render(ahead, papers[0].px).catch(() => {}); }, 350);
}
// Saved page counts can be out of date after an iPad update: count again and stay at the same words
async function recount(at) {
  const l = bk.layout; l.distrust = true; await l.count(); if (!bk) return;
  meta.pages = l.pages; $('#seek').max = l.pages; pageInfo.clear(); go(l.page(at.c, at.k), true);
}
function discard(s) { s.papers.forEach((p) => { p.marks.width = p.marks.height = 0; }); s.remove(); }
const turn = (d) => { const n = left + d * (two() ? 2 : 1); if (n >= 1 && n <= meta.pages) { closePops(); go(n); } };
function place() {
  ox = clamp(ox, innerWidth * (1 - zoom), 0); oy = clamp(oy, innerHeight * (1 - zoom), 0);
  $('#zoomer').style.transform = zoom === 1 ? '' : `translate(${ox}px,${oy}px) scale(${zoom})`;
}
function zoomTo(z, cx, cy) { z = clamp(z, 1, 5); ox = cx - ((cx - ox) * z) / zoom; oy = cy - ((cy - oy) * z) / zoom; zoom = z; place(); }
let sharpTimer;
const sharpen = () => { clearTimeout(sharpTimer); sharpTimer = setTimeout(() => { if (!meta) return; if (!live) go(left, true); else sharpen(); }, 250); };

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
      const w = i.at === null ? i.k === k && { r: [[0, 0]] } : words.find((x) => x.s === i.at); if (!w) continue;
      const dy = w.r[0][1]; out.push({ ...i, ref: i, pts: i.pts.map((v, j) => (j % 3 === 1 ? v + dy : v)) });
    }
  }
  return out;
}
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
const drawMarksAll = () => sheet?.papers.forEach((p) => drawMarks(p));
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
  const popOpen = !$('#noteBox').hidden || !$('#papers').hidden || !$('#side').hidden;
  if (popOpen) { closePops(); $('#side').hidden = true; return; }
  try { stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  if (e.pointerType === 'touch') return fingerDown(e);
  if (e.button > 0 || live) return;
  penAt = performance.now(); gesture = null; fingers.forEach((f) => (f.dead = true));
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
  const q = live.s.pts, n = q.length;
  if (n) {
    if (Math.hypot(q[n - 3] - x, q[n - 2] - y) < 0.35 / zoom) return;
    pr = q[n - 1] * 0.6 + pr * 0.4;
  }
  const r = (v) => Math.round(v * 100) / 100;
  q.push(r(x), r(y), r(pr));
}
function rub(x, y) {
  const h = hits(live.p, x, y, 5 / zoom); if (!h.length) return;
  live.del.push(...h); const ids = new Set(h.map((i) => i.id)); items = items.filter((i) => !ids.has(i.id)); drawMarks(live.p);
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
      // In a book a highlight can run on to the facing page
      const q = bk && paperAt(ev.clientX, ev.clientY), over = q && q !== p && q.info.c === p.info.c && q.info.words.length ? q : p;
      const box = over.getBoundingClientRect();
      live.q = over; live.b = over === p ? wordAt(p.info.words, x, y) : wordAt(over.info.words, ((ev.clientX - box.left) / box.width) * over.info.w, ((ev.clientY - box.top) / box.height) * over.info.h);
    }
  }
  if (live.s) {
    if (live.s.pts.length / 3 > before) { const ctx = p.marks.getContext('2d'); ctx.setTransform(p.unit, 0, 0, p.unit, 0, 0); drawStroke(ctx, live.s, before, false); }
  } else if (live.tool === 'hl' && live.moved && !live.raf) {
    live.raf = requestAnimationFrame(() => { if (!live) return; live.raf = 0; if (bk) { const t = { id: 'live', type: 'hl', ch: live.p.info.c, c: prefs.hl, L: reach(live) }; sheet.papers.forEach((p2) => drawMarks(p2, t)); return; } drawMarks(live.p, { type: 'hl', c: prefs.hl, ...span(live.p.info.words, Math.min(live.a, live.b), Math.max(live.a, live.b)) }); });
  }
});
const reach = (l) => { const a = l.p.info.words[l.a], b = l.q.info.words[l.b]; return { start: Math.min(a.s, b.s), end: Math.max(a.e, b.e) }; };
let lastInk = null;
function penUp(e) {
  if (!live || e.pointerId !== live.id) return;
  penAt = performance.now();
  const l = live; live = null; cancelAnimationFrame(l.raf);
  if (l.s) { if (bk) anchor(l); return edit([l.s], []); }
  if (l.tool === 'erase') { if (l.del.length) { undo.push({ add: [], del: l.del }); redo = []; if (bk) toSteep([], l.del); changed(); } return; }
  const r = l.p.getBoundingClientRect(), x = ((l.x0 - r.left) / r.width) * l.p.info.w, y = ((l.y0 - r.top) / r.height) * l.p.info.h;
  const on = !l.moved && hits(l.p, x, y, 0).find((i) => i.type === 'hl');
  if (on) { openNote(on); return; }
  if (bk) return keepInBook(l);
  // A new highlight that touches an old one grows it, and keeps its note.
  let a = Math.min(l.a, l.b), b = Math.max(l.a, l.b);
  const merged = items.filter((i) => i.type === 'hl' && i.page === l.p.n && i.a <= b && i.b >= a);
  merged.forEach((m) => { a = Math.min(a, m.a); b = Math.max(b, m.b); });
  const note = merged.map((m) => m.note).filter(Boolean).join('\n');
  edit([{ id: uid(), type: 'hl', page: l.p.n, c: prefs.hl, note, at: Date.now(), ...span(l.p.info.words, a, b) }], merged);
}
// Handwriting in a book is tied to the nearest word. Strokes written together share one word, so letters never drift apart.
function anchor(l) {
  const s = l.s, { c, k, words } = l.p.info, now = performance.now(), near = lastInk && lastInk.n === l.p.n && now - lastInk.t < 2500 && Math.abs(lastInk.y - s.pts[1]) < 90;
  let w = near ? words.find((x) => x.s === lastInk.at) : null;
  if (!w) w = words[wordAt(words, s.pts[0], s.pts[1])] || null;
  s.ch = c; delete s.page; s.at = w ? w.s : null; if (!w) s.k = k;
  lastInk = { n: l.p.n, t: now, y: s.pts[1], at: s.at };
  const dy = w ? w.r[0][1] : 0; s.pts = s.pts.map((v, i) => (i % 3 === 1 ? Math.round((v - dy) * 100) / 100 : v));
}
function keepInBook(l) {
  let { start, end } = reach(l); const { c, full } = l.p.info, now = Date.now();
  const first = sheet.papers.some((p) => p.info.c === c && p.info.words[0]?.s === start), last = sheet.papers.some((p) => p.info.c === c && p.info.words.at(-1)?.e === end);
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
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now(), dead: !!live });
  if (live) return;
  const f = [...fingers.values()].filter((v) => !v.dead);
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
  } else if (on.length === 1 && zoom > 1) { ox += dx; oy += dy; place(); }
}
function fingerUp(e, cancelled) {
  const f = fingers.get(e.pointerId); fingers.delete(e.pointerId);
  if (!f) return;
  if (f.pinched) { if (fingers.size === 0 || gesture) { gesture = null; if (zoom < 1.06) { zoom = 1; ox = oy = 0; place(); } sharpen(); } return; }
  if (cancelled || f.dead || live || fingers.size) return;
  const dx = f.x - f.x0, dy = f.y - f.y0, dt = performance.now() - f.t;
  if (Math.hypot(dx, dy) < 9) {
    // A palm lifting just after writing must not turn the page.
    if (dt > 350 || performance.now() - penAt < 900) return;
    const p = paperAt(f.x, f.y);
    if (p) { const [x, y] = local(p, { clientX: f.x, clientY: f.y }), h = hits(p, x, y, 0).find((i) => i.type === 'hl'); if (h) return openNote(h); }
    const link = bk && document.elementsFromPoint(f.x, f.y).find((n) => n.closest?.('.flow'))?.closest('a');
    if (link?.dataset.goto) return follow(link.dataset.goto); if (link?.href) { window.open(link.href, '_blank', 'noopener'); return; }
    if (f.x < innerWidth * 0.15) turn(-1); else if (f.x > innerWidth * 0.85) turn(1); else bare(!$('#reader').classList.contains('bare'), true);
  } else if (zoom === 1 && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 900) turn(dx < 0 ? 1 : -1);
}
stage.addEventListener('wheel', (e) => { e.preventDefault(); if (e.ctrlKey) { zoomTo(zoom * Math.exp(-e.deltaY / 120), e.clientX, e.clientY); sharpen(); } else if (zoom > 1) { ox -= e.deltaX; oy -= e.deltaY; place(); } }, { passive: false });
let returnTo = 0;
async function follow(to) {
  const c = bk.layout.links[to]; if (typeof c !== 'number') return;
  returnTo = left; await go(bk.layout.page(c, await bk.layout.find(c, { aid: to }))); $('#returnPill').textContent = `Back to page ${returnTo}`; $('#returnPill').hidden = returnTo === left;
}
$('#returnPill').onclick = () => { $('#returnPill').hidden = true; go(returnTo); };
function bare(on, again) { $('#reader').classList.toggle('bare', on); if (again) go(left, true); }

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
$('#spread').onclick = () => { prefs.two = !prefs.two; savePrefs(); drawTools(); if (prefs.two && innerWidth <= innerHeight) toast('Turn the iPad sideways to see two pages'); go(left, true); };

function setPaper(name) { prefs.paper = name; savePrefs(); applyPaper(); drawPapers(); drawTools(); go(left, true); }
function drawPapers() {
  $('#papers .grid').replaceChildren(...Object.entries(PAPERS).map(([k, [b, f]]) => { const n = el('button', { textContent: k, ariaPressed: String(prefs.paper === k), onclick: () => setPaper(k) }); n.style.background = b; n.style.color = f; return n; }));
  $('#custom').value = prefs.custom;
}
$('#custom').onchange = (e) => { prefs.custom = e.target.value; setPaper('custom'); };
$('#paperBtn').onclick = () => { const o = $('#papers').hidden; closePops(); $('#side').hidden = true; if (o) { drawPapers(); $('#papers').hidden = false; } };

/* ---------- notes ---------- */
let noted = null;
function openNote(h) {
  closePops(); noted = h;
  $('#noteBox blockquote').textContent = h.text; $('#noteBox textarea').value = h.note || '';
  dots($('#noteColours'), HLS, h.c, (c) => { const n = keepNote({ c }); if (n) openNote(n); });
  $('#noteBox').hidden = false;
}
function keepNote(more = {}) {
  if (!noted) return null;
  const n = { ...noted, note: $('#noteBox textarea').value.trim(), ...more }, old = noted; noted = null;
  if (n.note === (old.note || '') && n.c === old.c) return old;
  edit([n], [old]); return n;
}
function closePops() { keepNote(); $('#noteBox').hidden = true; $('#papers').hidden = true; document.activeElement?.blur?.(); }
$('#noteDone').onclick = closePops;
$('#noteDelete').onclick = () => { const h = noted; noted = null; closePops(); edit([], [h]); };

const sorted = () => items.filter((i) => i.type === 'hl').sort(bk ? (a, b) => (a.ch ?? 1e9) - (b.ch ?? 1e9) || (a.src.start || 0) - (b.src.start || 0) : (a, b) => a.page - b.page || a.a - b.a);
let tab = 'marks';
document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; drawList(); }));
$('#smaller').onclick = () => resize(-1); $('#larger').onclick = () => resize(1);
const inkPages = () => [...new Set(items.filter((i) => i.type !== 'hl').map((i) => i.page))].sort((a, b) => a - b);
const jump = async (i) => { if (typeof i.ch !== 'number') return toast('These words were not found in this copy of the book'); $('#side').hidden = true; const p = await pageOf(i); if (!visible().includes(p)) await go(p); if (i.type === 'hl') { const now = items.find((x) => x.id === i.id); if (now) openNote(now); } };
function drawBookList() {
  const l = bk.layout, contents = tab === 'contents', here = sheet?.papers[0]?.info.c;
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === tab)); $('#side footer').hidden = contents;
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
  $('#mdShare').disabled = $('#mdCopy').disabled = !rows.length;
}
function drawList() {
  if (bk) return drawBookList();
  $('#side footer').hidden = false;
  const rows = [...sorted().map((h) => ({ page: h.page, h })), ...inkPages().map((page) => ({ page }))].sort((a, b) => a.page - b.page || !a.h - !b.h);
  $('#list').replaceChildren(...rows.map(({ page, h }) => {
    const b = el('button', { onclick: async () => { $('#side').hidden = true; if (!visible().includes(page)) await go(page); if (h) openNote(items.find((i) => i.id === h.id)); } }, el('span', { className: 'p', textContent: `Page ${page}` }));
    if (h) { const q = el('span', { className: 'q', textContent: h.text }); q.style.setProperty('--c', tone(HLS[h.c])); b.append(q); if (h.note) b.append(el('span', { className: 'n', textContent: h.note })); }
    else b.append(el('span', { textContent: 'Handwriting' }));
    return b;
  }));
  if (!rows.length) $('#list').append(el('p', { className: 'small', textContent: 'Choose the highlighter and draw across a line. The words appear here, ready to export.' }));
  $('#mdShare').disabled = $('#mdCopy').disabled = $('#pdfOut').disabled = !rows.length;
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
    return out.join('\n');
  }
  const out = [`# ${meta.name}`, ''], inks = new Set(inkPages());
  for (const p of [...new Set([...items.map((i) => i.page)])].sort((a, b) => a - b)) {
    out.push(`## Page ${p}`, '');
    for (const h of sorted().filter((i) => i.page === p)) { out.push(`> ${h.text}`, ''); if (h.note) out.push(h.note, ''); }
    if (inks.has(p)) out.push('*Handwriting on this page (see the marked PDF).*', '');
  }
  return out.join('\n');
}
const fileName = (s) => s.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';
async function hand(file) {
  if (navigator.maxTouchPoints > 1 && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = el('a', { href: URL.createObjectURL(file), download: file.name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
$('#mdShare').onclick = () => hand(new File([markdown()], `${fileName(meta.name)}.md`, { type: 'text/markdown' }));
$('#mdCopy').onclick = async () => { try { await navigator.clipboard.writeText(markdown()); toast('Copied. Paste it into your notes.'); } catch { toast('Copying was blocked. Use Export instead.'); } };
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
  if (e.key === 'ArrowRight' || e.key === ' ') turn(1); else if (e.key === 'ArrowLeft') turn(-1); else if (e.key === 'Escape') { closePops(); $('#side').hidden = true; }
});
let sizeTimer, lastW = innerWidth;
addEventListener('resize', () => { if (!meta || (innerWidth === lastW && document.activeElement?.matches('textarea'))) return; lastW = innerWidth; clearTimeout(sizeTimer); sizeTimer = setTimeout(() => { if (meta) { zoom = 1; ox = oy = 0; dropUnused(); go(left, true); } }, 150); });
function dropUnused() { for (const [k, c] of rendered) if (!c.isConnected) { c.width = c.height = 0; rendered.delete(k); } }

applyPaper();
const asked = /^#book=(bk-[a-z0-9]+)$/.exec(location.hash);
if (asked) { fromSteep = true; history.replaceState(null, '', location.pathname); openDoc(asked[1]); }
drawShelf().catch(() => toast('This browser is blocking storage, so PDFs cannot be kept here.'));
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // Steep's own service worker keeps the files it sees, so touching each once makes this page work offline.
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  navigator.serviceWorker.ready.then(() => setTimeout(() => ['./pencil.html', './pencil.js', './pencil-book.js', './books-core.js', './vendor/pdfjs/pdf.min.mjs', './vendor/pdfjs/pdf.worker.min.mjs', './vendor/pdf-lib.min.js', './vendor/fflate.js'].forEach((u) => fetch(u).catch(() => {})), 1500));
}
