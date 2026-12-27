// EPUB side of Steep Pencil. Books, highlights and reading position live in Steep's own shelf (IndexedDB "steep_books"),
// so both readers always show the same book. This file reads and writes that shelf and lays chapters out as fixed pages.
const Books = window.SteepBooks;
// The page is the shape of the screen, so this changes with the window. One unit is about 1.35 screen pixels on an iPad.
export const PAGE = { w: 600, h: 800, x: 78, y: 48, col: 444, room: 710 };
export function shape(w, h, size, top, bottom) {
  const x = Math.round(Math.max(Math.min(78, Math.max(26, w * 0.1)), (w - size * 36) / 2)), y = Math.round(top);
  Object.assign(PAGE, { w, h, x, y, col: w - 2 * x, room: h - y - bottom });
  const st = document.documentElement.style;
  for (const [k, v] of Object.entries({ pw: w, ph: h, px: x, py: y, col: PAGE.col, gap: 2 * x, room: PAGE.room })) st.setProperty(`--${k}`, `${v}px`);
}
export const SIZES = [13.5, 15, 16.5, 18, 20, 22.5];
const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, pre, img, tr, dt, dd'; // same list as Steep's bookBlocks(), positions depend on it

/* ---------- Steep's shelf ---------- */
let dbp;
const db = () => (dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open('steep_books', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('books', { keyPath: 'id' }); r.result.createObjectStore('files', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
async function run(store, mode, fn) {
  const t = (await db()).transaction(store, mode), r = fn(t.objectStore(store));
  return new Promise((ok, no) => { t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error || new Error('Storage failed')); });
}
export const shelf = async () => (await run('books', 'readonly', (s) => s.getAll())).filter((b) => !b.deleted && b.file);
export const getBook = (id) => run('books', 'readonly', (s) => s.get(id));
export const getFile = (id) => run('files', 'readonly', (s) => s.get(id));

// Joins with whatever Steep has stored meanwhile, and marks the book so Steep syncs it next time it is open.
export async function saveBook(book) {
  book.updatedAt = Date.now(); book.dirty = true;
  await run('books', 'readwrite', (s) => {
    const r = s.get(book.id);
    r.onsuccess = () => { const j = Books.mergeBooks(r.result, book); if (j !== book) Object.assign(book, j, { dirty: true }); s.put(book); };
  });
}
// Stores what a sync brought back. Anything changed while it was running stays marked for the next one.
export async function afterSync(joined, u, sentAt) {
  await run('books', 'readwrite', (s) => {
    const r = s.get(joined.id);
    r.onsuccess = () => {
      const now = r.result; if (!now || now.deleted) return;
      const later = now.updatedAt !== sentAt, out = { ...Books.mergeBooks(now, { ...joined, updatedAt: u }), syncedAt: u, dirty: later };
      out.updatedAt = later ? Math.max(now.updatedAt, u + 1) : u; s.put(out);
    };
  });
}
export const merge = Books.mergeBooks;
export const bookmarksOf = Books.bookmarksOf;
async function smallCover(cover) {
  if (!cover) return '';
  const url = URL.createObjectURL(new Blob([cover.bytes], { type: cover.type }));
  try {
    const img = new Image(); img.src = url; await img.decode();
    const c = document.createElement('canvas'); c.width = 240;
    c.height = Math.round(240 * Math.min(1.8, Math.max(1, img.naturalWidth ? img.naturalHeight / img.naturalWidth : 1.5)));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  } catch { return ''; } finally { URL.revokeObjectURL(url); }
}
// The same steps as addEpub() in Steep's index.html, so a book added here is a normal Steep book.
export async function addEpub(buffer) {
  const epub = Books.openEpub(buffer), bytes = new Uint8Array(buffer), now = Date.now();
  let sample = bytes.length + ':';
  for (let i = 0; i < bytes.length; i += Math.max(1, Math.floor(bytes.length / 4000))) sample += String.fromCharCode(bytes[i]);
  const hash = Books.hash(sample), key = Books.titleKey(epub.title);
  const have = await run('books', 'readonly', (s) => s.getAll()), here = have.filter((b) => !b.deleted);
  const fresh = () => {
    let id = 'bk-' + Books.hash(key);
    if (here.some((b) => b.id === id)) id = 'bk-' + Books.hash(key + '|' + Books.lettersOnly(epub.author) + '|' + now);
    return { id, kind: 'book', title: epub.title, author: epub.author, tags: [], highlights: [], removed: {}, savedAt: now, updatedAt: now, archived: false, cover: '', coverUrl: '', url: '', file: null };
  };
  let book = here.find((b) => Books.titleKey(b.title) === key && Books.sameAuthor(b.author, epub.author));
  if (book && book.file && book.file.hash !== hash) book = here.find((b) => b.file && b.file.hash === hash) || fresh();
  book ||= fresh();
  await run('files', 'readwrite', (s) => s.put({ id: book.id, hash, buffer, parsed: { v: 1, chapters: epub.chapters, contents: epub.contents, links: epub.links } }));
  if (!(book.file && book.file.hash === hash)) book.file = { hash, size: bytes.length, up: false };
  book.source = 'Your EPUB'; book.lang = epub.lang; book.author ||= epub.author;
  book.cover = (await smallCover(epub.cover)) || book.cover || '';
  book.length = epub.chapters.reduce((n, c) => n + c.len, 0);
  Books.placeHighlights(book.highlights, epub.chapters);
  await saveBook(book);
  return book;
}

/* ---------- laying a book out as pages ---------- */
const textNodes = (root) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), out = []; let n; while ((n = w.nextNode())) out.push(n); return out; };

export class BookLayout {
  constructor(book, row, host) {
    Object.assign(this, { book, buffer: row.buffer, chapters: row.parsed.chapters, contents: row.parsed.contents || [], links: row.parsed.links || {}, host, ready: [], urls: [], counts: [], starts: [] });
    this.total = this.chapters.reduce((n, c) => n + c.len, 0) || 1;
    this.lang = (/^[a-z]{2,3}/i.exec(book.lang || '') || [])[0] || '';
  }
  // A chapter ready to copy: pictures in place with their sizes known, and its words with their positions in the text
  prepare(c) {
    return (this.ready[c] ||= (async () => {
      const t = document.createElement('template'); t.innerHTML = this.chapters[c].html; // cleaned by cleanInto() when added
      const root = t.content, imgs = [...root.querySelectorAll('img[data-src]')];
      root.querySelectorAll('a[data-goto]').forEach((a) => { if (/^[\[(]?(\d{1,4}|[*†‡§]+)[\])]?$/.test(a.textContent.trim()) && !a.closest('sup')) a.classList.add('bk-noteref'); });
      if (imgs.length) {
        const found = Books.readImages(this.buffer, imgs.map((i) => i.getAttribute('data-src'))), kinds = { svg: 'image/svg+xml', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
        await Promise.all(imgs.map(async (i) => {
          const src = i.getAttribute('data-src'); if (!found[src]) return;
          const url = URL.createObjectURL(new Blob([found[src]], { type: kinds[src.split('.').pop().toLowerCase()] || 'image/jpeg' })); this.urls.push(url);
          const probe = new Image(); probe.src = url;
          await Promise.race([probe.decode().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
          i.src = url; if (probe.naturalWidth) { i.setAttribute('width', probe.naturalWidth); i.setAttribute('height', probe.naturalHeight); }
        }));
      }
      const nodes = textNodes(root), words = []; let text = '', cur = null, box = null, first = true;
      const close = () => { if (cur) words.push(cur); cur = null; };
      for (const n of nodes) {
        const b = n.parentElement && n.parentElement.closest('p,h1,h2,h3,h4,h5,h6,li,dt,dd,td,th,caption,figcaption,blockquote,pre,div,table,ul,ol');
        if (b !== box || (n.previousSibling && n.previousSibling.nodeName === 'BR')) { close(); first = true; }
        box = b;
        for (const m of n.nodeValue.matchAll(/\s+|\S+/g)) {
          if (!m[0].trim()) { close(); continue; }
          const s = text.length + m.index;
          if (cur) { cur.t += m[0]; cur.e = s + m[0].length; } else { cur = { t: m[0], s, e: s + m[0].length }; if (first) cur.first = 1; first = false; }
        }
        text += n.nodeValue;
      }
      close();
      return { root, text, words };
    })());
  }
  setSize(size) { this.size = size; this.line = Math.round(size * 1.58 * 10) / 10; this.height = Math.floor(PAGE.room / this.line) * this.line; }
  async flow(c) {
    const { root } = await this.prepare(c), f = document.createElement('div');
    f.className = 'flow'; if (this.lang) f.lang = this.lang;
    Object.assign(f.style, { fontSize: `${this.size}px`, lineHeight: `${this.line}px`, height: `${this.height}px` });
    f.append(document.importNode(root, true)); return f;
  }
  static pagesIn(f) { return Math.max(1, Math.round((f.scrollWidth + PAGE.w - PAGE.col) / PAGE.w)); }
  // Runs fn on a laid-out chapter that nobody sees
  async off(c, fn) { const f = await this.flow(c); this.host.append(f); try { return fn(f); } finally { f.remove(); } }
  async count(progress) {
    const key = [this.book.file.hash, this.size, PAGE.col.toFixed(1), this.height.toFixed(1), navigator.userAgent].join('|'), slot = `steep_pencil_shapes_${this.book.id}`;
    let saved; try { saved = JSON.parse(localStorage.getItem(slot)); } catch { /* no cache */ }
    const known = saved?.find?.((x) => x.key === key);
    this.key = key;
    if (known && known.counts.length === this.chapters.length && !this.distrust) this.counts = known.counts;
    else {
      const out = []; let t = performance.now();
      for (let c = 0; c < this.chapters.length; c++) {
        out.push(await this.off(c, BookLayout.pagesIn));
        if (performance.now() - t > 60) { progress?.((c + 1) / this.chapters.length); await new Promise((r) => setTimeout(r)); t = performance.now(); }
      }
      this.counts = out;
      try { localStorage.setItem(slot, JSON.stringify([{ key, counts: out }, ...(saved || []).filter((x) => x.key !== key)].slice(0, 8))); } catch { /* full */ }
    }
    let n = 0; this.starts = this.counts.map((k) => { const s = n; n += k; return s; }); this.pages = n;
  }
  at(n) { let c = this.starts.length - 1; while (c > 0 && this.starts[c] >= n) c--; return { c, k: n - 1 - this.starts[c] }; }
  page(c, k) { return this.starts[c] + Math.min(k, this.counts[c] - 1) + 1; }

  static range(nodes, s, e) {
    const r = document.createRange(); let pos = 0, open = false;
    for (const n of nodes) { const end = pos + n.nodeValue.length; if (!open && s < end) { r.setStart(n, s - pos); open = true; } if (e <= end) { r.setEnd(n, e - pos); break; } pos = end; }
    return r;
  }
  static col(f, rect) { const o = f.getBoundingClientRect(); return Math.max(0, Math.floor((rect.left - o.left + 1) / ((o.width / PAGE.col) * PAGE.w))); }
  // The words on page k, measured in page units
  async words(f, c, k) {
    const { words } = await this.prepare(c); if (!words.length) return [];
    const nodes = textNodes(f), starts = []; let p = 0; for (const n of nodes) { starts.push(p); p += n.nodeValue.length; }
    const nodeAt = (o) => { let lo = 0, hi = nodes.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= o) lo = m; else hi = m - 1; } return lo; };
    const rects = (w) => { const r = document.createRange(), a = nodeAt(w.s), b = nodeAt(w.e - 1); r.setStart(nodes[a], w.s - starts[a]); r.setEnd(nodes[b], w.e - starts[b]); return [...r.getClientRects()].filter((q) => q.width > 0.2); };
    const colOf = (i) => { const r = rects(words[i]); return r.length ? BookLayout.col(f, r[0]) : -1; };
    let lo = 0, hi = words.length; while (lo < hi) { const m = (lo + hi) >> 1; if (colOf(m) >= k) hi = m; else lo = m + 1; }
    const o = f.getBoundingClientRect(), u = o.width / PAGE.col, out = [];
    for (let i = lo; i < words.length; i++) {
      const r = rects(words[i]); if (!r.length) continue;
      if (BookLayout.col(f, r[0]) > k) break;
      const mine = r.map((q) => [(q.left - o.left) / u + PAGE.x - k * PAGE.w, (q.top - o.top) / u + PAGE.y, (q.right - o.left) / u + PAGE.x - k * PAGE.w, (q.bottom - o.top) / u + PAGE.y]).filter((q) => q[0] > -5 && q[0] < PAGE.w);
      if (mine.length) out.push({ ...words[i], r: mine });
    }
    return out;
  }
  // Which page of chapter c holds a character, a named anchor, or a position saved by Steep
  find(c, to) {
    return this.off(c, (f) => {
      if (typeof to.off === 'number') { const r = BookLayout.range(textNodes(f), to.off, to.off + 1).getClientRects()[0]; return r ? BookLayout.col(f, r) : 0; }
      if (to.aid) { const e = [...f.querySelectorAll('[data-aid]')].find((x) => x.getAttribute('data-aid') === to.aid); return e ? BookLayout.col(f, e.getClientRects()[0] || e.getBoundingClientRect()) : 0; }
      const b = f.querySelectorAll(BLOCKS)[to.b]; if (!b) return 0;
      const pieces = [...b.getClientRects()].filter((r) => r.height > 0); let left = (to.w || 0) * pieces.reduce((n, r) => n + r.height, 0) + 2;
      const hit = pieces.find((r) => (left -= r.height) < 0) || pieces[pieces.length - 1];
      return hit ? BookLayout.col(f, hit) : 0;
    });
  }
  // This page as a Steep reading position
  position(f, c, k) {
    const blocks = f.querySelectorAll(BLOCKS); let b = 0, w = 0;
    for (let i = 0; i < blocks.length; i++) {
      const r = [...blocks[i].getClientRects()].filter((q) => q.height > 0); if (!r.length || BookLayout.col(f, r[r.length - 1]) < k) continue;
      b = i; const all = r.reduce((n, q) => n + q.height, 0); w = r.filter((q) => BookLayout.col(f, q) < k).reduce((n, q) => n + q.height, 0) / all; break;
    }
    const before = this.chapters.slice(0, c).reduce((n, x) => n + x.len, 0), part = this.counts[c] > 1 ? k / (this.counts[c] - 1) : 1;
    return { c, b, w: Math.round(w * 1000) / 1000, p: Math.round(Math.min(1, (before + this.chapters[c].len * part) / this.total) * 10000) / 10000, t: Date.now() };
  }
  destroy() { this.urls.forEach((u) => URL.revokeObjectURL(u)); this.host.replaceChildren(); }
}

// Same rule as locateHighlight() in Steep: exact words, choosing the copy whose neighbours match
export function locate(full, h) {
  const text = h.at || h.text; if (!text) return null;
  let best = null, score = -Infinity, i = full.indexOf(text);
  for (let n = 0; i !== -1 && n < 500; n++, i = full.indexOf(text, i + 1)) {
    let s = 0;
    if (h.prefix && full.slice(Math.max(0, i - h.prefix.length), i) === h.prefix) s += 2;
    if (h.suffix && full.slice(i + text.length, i + text.length + h.suffix.length) === h.suffix) s += 2;
    if (typeof h.start === 'number') s -= Math.abs(i - h.start) / 1e6;
    if (s > score) { score = s; best = { start: i, end: i + text.length }; }
  }
  return best;
}
