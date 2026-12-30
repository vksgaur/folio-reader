/* Steep Books: reading EPUB files, fetching free classics and understanding Kindle exports.
   Nothing here touches the page or storage; index.html does that. Exposes window.SteepBooks. */
(function () {
  'use strict';

  /* ---------------- Small helpers ---------------- */

  function hash(str) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }

  const NOT_WORD = /[^\p{L}\p{N}\p{M}]+/gu;

  function lettersOnly(s) {
    return String(s || '').toLowerCase().replace(NOT_WORD, '');
  }

  // "The Brothers Karamazov (Penguin Classics)" and "Brothers Karamazov: A Novel" are the same book
  function titleKey(title) {
    let t = String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const short = t.replace(/[([].*$/, '').replace(/\s*[:;–—].*$/, '').replace(/\s-\s.*$/, '');
    if (lettersOnly(short).length >= 2) t = short;
    t = t.replace(/^\s*(the|a|an)\s+/, '');
    return lettersOnly(t);
  }

  // Names are spelled many ways (Dostoevsky, Dostoyevsky), so compare without vowels
  function sameAuthor(a, b) {
    if (!a || !b) return true;
    const bones = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .split(NOT_WORD).filter((w) => w.length > 2).map((w) => (/[a-z]/.test(w) ? w.replace(/[aeiouy]/g, '') || w : w));
    const one = new Set(bones(a));
    return bones(b).some((w) => one.has(w));
  }

  function tidyAuthor(raw) {
    const s = String(raw || '').replace(/\s+/g, ' ').replace(/^\s*(by|author)\s*:?\s+/i, '').trim();
    return s.split(/\s*;\s*/).filter(Boolean).map((name) => {
      const parts = name.split(/\s*,\s*/);
      return parts.length === 2 ? parts[1] + ' ' + parts[0] : name;
    }).join(', ');
  }

  function parseXml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    return doc.getElementsByTagName('parsererror').length ? new DOMParser().parseFromString(text, 'text/html') : doc;
  }

  function byName(root, name) {
    return Array.from(root.getElementsByTagNameNS('*', name));
  }

  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (err) { return s; }
  }

  // Resolve "../text/ch1.xhtml#a" against the file it appears in
  function resolvePath(base, href) {
    const [rawPath, ...rest] = String(href || '').split('#');
    const frag = safeDecode(rest.join('#'));
    if (!rawPath) return { path: base, frag };
    const out = rawPath.startsWith('/') ? [] : base.split('/').slice(0, -1);
    safeDecode(rawPath.split('?')[0]).split('/').forEach((p) => {
      if (p === '..') out.pop();
      else if (p && p !== '.') out.push(p);
    });
    return { path: out.join('/'), frag };
  }

  /* ---------------- EPUB ---------------- */

  const KEEP_TAGS = new Set(('p h1 h2 h3 h4 h5 h6 blockquote ul ol li dl dt dd em i strong b small sup sub br hr a img ' +
    'table thead tbody tfoot tr td th caption pre code figure figcaption span div s u cite q ruby rt rp').split(' '));
  const DROP_TAGS = new Set('script style head link meta title iframe object embed audio video form input button textarea select template noscript math'.split(' '));
  const BLOCK_BOXES = new Set('div ul ol dl blockquote table thead tbody tfoot tr figure'.split(' '));

  // Copy only plain, safe markup out of a book page. Scripts, styles and event handlers never get through.
  function cleanInto(source, target, path, inPre) {
    source.childNodes.forEach((node) => {
      if (node.nodeType === 3 || node.nodeType === 4) {
        let text = node.nodeValue.replace(/[\u00ad\u2060\ufeff]/g, '');
        if (!inPre) text = text.replace(/[ \t\r\n\f]+/g, ' ');
        if (!text) return;
        if (!text.trim() && BLOCK_BOXES.has(target.nodeName.toLowerCase())) text = '\n';
        target.appendChild(document.createTextNode(text));
        return;
      }
      if (node.nodeType !== 1) return;
      const name = node.localName.toLowerCase();
      if (DROP_TAGS.has(name)) return;
      const id = node.getAttribute('id') || (name === 'a' ? node.getAttribute('name') : '');

      if (name === 'svg') {
        const image = byName(node, 'image')[0];
        const src = image && (image.getAttribute('href') || image.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || image.getAttribute('xlink:href'));
        if (src && !/^(data|https?):/i.test(src)) {
          const img = document.createElement('img');
          img.setAttribute('data-src', resolvePath(path, src).path);
          target.appendChild(img);
        }
        return;
      }

      const mapped = KEEP_TAGS.has(name) ? name
        : /^(section|article|aside|header|footer|main|nav|center|hgroup|address)$/.test(name) ? 'div' : 'span';
      const el = document.createElement(mapped);
      if (id) el.setAttribute('data-aid', path + '#' + id);
      const lang = node.getAttribute('lang') || node.getAttribute('xml:lang');
      if (lang && /^[a-z-]{2,20}$/i.test(lang)) el.setAttribute('lang', lang);
      const hints = [node.getAttribute('class'), node.getAttribute('style'), node.getAttribute('align'),
        node.getAttribute('epub:type'), name === 'center' ? 'center' : ''].join(' ').toLowerCase();
      if (/cent(er|re)/.test(hints)) el.classList.add('bk-center');
      if (/poem|poetry|verse|stanza|hymn|song/.test(hints)) el.classList.add('bk-verse');

      if (name === 'img') {
        const src = node.getAttribute('src');
        if (!src || /^(data|https?):/i.test(src)) return;
        el.setAttribute('data-src', resolvePath(path, src).path);
        el.setAttribute('alt', node.getAttribute('alt') || '');
        if (/black-on-transparent/.test(hints)) el.classList.add('bk-ink');
      } else if (name === 'a') {
        const href = node.getAttribute('href') || '';
        if (/^https?:/i.test(href)) {
          el.setAttribute('href', href);
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener noreferrer');
        } else if (href && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
          const to = resolvePath(path, href);
          el.setAttribute('data-goto', to.path + '#' + to.frag);
          el.setAttribute('href', '#');
        }
      } else if (name === 'td' || name === 'th') {
        ['colspan', 'rowspan'].forEach((k) => {
          if (/^\d{1,2}$/.test(node.getAttribute(k) || '')) el.setAttribute(k, node.getAttribute(k));
        });
      }
      cleanInto(node, el, path, inPre || name === 'pre');
      target.appendChild(el);
    });
  }

  function readToc(opf, manifest, opfPath, textOf) {
    const entries = [];
    const label = (el) => (el ? el.textContent.replace(/[\u00ad\u2060]/g, '').replace(/\s+/g, ' ').trim() : '');

    const nav = manifest.find((m) => /\bnav\b/.test(m.props));
    if (nav && textOf(nav.path)) {
      const doc = parseXml(textOf(nav.path));
      const navs = byName(doc, 'nav');
      const toc = navs.find((n) => /\btoc\b/.test(n.getAttribute('epub:type') || '')) || navs[0];
      const walk = (list, depth) => Array.from(list.children).forEach((li) => {
        if (li.localName !== 'li') return;
        const link = Array.from(li.children).find((c) => c.localName === 'a' || c.localName === 'span');
        const href = link && link.getAttribute('href');
        if (href) entries.push(Object.assign({ title: label(link), depth }, resolvePath(nav.path, href)));
        Array.from(li.children).filter((c) => c.localName === 'ol').forEach((ol) => walk(ol, depth + (link ? 1 : 0)));
      });
      if (toc) byName(toc, 'ol').slice(0, 1).forEach((ol) => walk(ol, 0));
      if (entries.length) return entries;
    }

    const spine = byName(opf, 'spine')[0];
    const ncx = manifest.find((m) => spine && m.id === spine.getAttribute('toc')) || manifest.find((m) => /ncx/.test(m.type));
    if (ncx && textOf(ncx.path)) {
      const walk = (parent, depth) => Array.from(parent.children).filter((c) => c.localName === 'navPoint').forEach((p) => {
        const kids = Array.from(p.children);
        const content = kids.find((c) => c.localName === 'content');
        if (content) {
          entries.push(Object.assign({ title: label(kids.find((c) => c.localName === 'navLabel')), depth },
            resolvePath(ncx.path, content.getAttribute('src'))));
        }
        walk(p, depth + 1);
      });
      byName(parseXml(textOf(ncx.path)), 'navMap').forEach((m) => walk(m, 0));
    }
    return entries;
  }

  // Take the anchor up to the outermost element it starts, so a split never cuts a heading in half
  function splitPointFor(root, anchor) {
    let el = anchor;
    while (el.parentNode !== root) {
      const before = document.createRange();
      before.setStart(el.parentNode, 0);
      before.setEndBefore(el);
      if (before.toString().trim() || before.cloneContents().querySelector('img')) break;
      el = el.parentNode;
    }
    return el;
  }

  const MAX_JOINED = 150000;

  function openEpub(buffer) {
    let files;
    try {
      files = window.fflate.unzipSync(new Uint8Array(buffer));
    } catch (err) {
      throw new Error('This file is not a readable EPUB. It may be damaged or only partly downloaded.');
    }
    const decoder = new TextDecoder();
    const textOf = (path) => (files[path] ? decoder.decode(files[path]) : '');

    const locks = textOf('META-INF/encryption.xml');
    const locked = byName(parseXml(locks || '<x/>'), 'EncryptionMethod')
      .some((m) => !/idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/.test(m.getAttribute('Algorithm') || ''));
    if (locked) throw new Error('This book is copy-protected by the store it came from, so Steep cannot open it.');

    const container = textOf('META-INF/container.xml');
    const rootfile = container && byName(parseXml(container), 'rootfile')[0];
    const opfPath = rootfile ? safeDecode(rootfile.getAttribute('full-path') || '') : Object.keys(files).find((f) => /\.opf$/i.test(f));
    if (!opfPath || !files[opfPath]) throw new Error('This file is not an EPUB book.');
    const opf = parseXml(textOf(opfPath));

    const manifest = byName(opf, 'item').map((item) => ({
      id: item.getAttribute('id') || '',
      path: resolvePath(opfPath, item.getAttribute('href') || '').path,
      type: item.getAttribute('media-type') || '',
      props: item.getAttribute('properties') || ''
    }));
    const byId = new Map(manifest.map((m) => [m.id, m]));
    const spine = byName(opf, 'itemref').map((r) => byId.get(r.getAttribute('idref'))).filter((m) => m && files[m.path]);
    if (!spine.length) throw new Error('This EPUB has no readable pages.');

    const metadata = byName(opf, 'metadata')[0] || opf;
    const one = (name) => { const el = byName(metadata, name)[0]; return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; };
    const metas = byName(metadata, 'meta');
    const roleOf = (el) => {
      const refined = metas.find((m) => m.getAttribute('property') === 'role' && m.getAttribute('refines') === '#' + el.getAttribute('id'));
      return el.getAttribute('opf:role') || (refined ? refined.textContent.trim() : '') || 'aut';
    };
    const creators = byName(metadata, 'creator');
    const authors = creators.filter((c) => roleOf(c) === 'aut');
    const author = (authors.length ? authors : creators).map((c) => tidyAuthor(c.textContent)).filter(Boolean).join(', ');

    const coverMeta = metas.find((m) => m.getAttribute('name') === 'cover');
    const coverItem = manifest.find((m) => /cover-image/.test(m.props)) ||
      (coverMeta && byId.get(coverMeta.getAttribute('content'))) ||
      manifest.find((m) => /^image\//.test(m.type) && /cover/i.test(m.id + m.path));
    const cover = coverItem && files[coverItem.path] ? { bytes: files[coverItem.path], type: coverItem.type } : null;

    /* Cut the book into chapters: a chapter begins wherever the contents list points */
    const toc = readToc(opf, manifest, opfPath, textOf).filter((t) => t.title && files[t.path]);
    const units = [];
    spine.forEach((page) => {
      const raw = textOf(page.path);
      let doc = new DOMParser().parseFromString(raw, 'application/xhtml+xml');
      if (doc.getElementsByTagName('parsererror').length) doc = new DOMParser().parseFromString(raw, 'text/html');
      const body = byName(doc, 'body')[0] || doc.documentElement;
      const root = document.createElement('div');
      cleanInto(body, root, page.path, false);

      const cuts = [];
      toc.forEach((entry, t) => {
        if (entry.path !== page.path) return;
        const anchor = entry.frag && Array.from(root.querySelectorAll('[data-aid]')).find((el) => el.getAttribute('data-aid') === page.path + '#' + entry.frag);
        const at = anchor ? splitPointFor(root, anchor) : root.firstChild;
        const same = cuts.find((c) => c.at === at);
        if (same) same.toc.push(t);
        else if (at) cuts.push({ at, toc: [t] });
      });
      cuts.sort((a, b) => (a.at.compareDocumentPosition(b.at) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));

      const pieces = [];
      for (let i = cuts.length - 1; i >= 0; i--) {
        const range = document.createRange();
        range.setStartBefore(cuts[i].at);
        range.setEnd(root, root.childNodes.length);
        const box = document.createElement('div');
        box.appendChild(range.extractContents());
        pieces.unshift({ box, toc: cuts[i].toc });
      }
      pieces.unshift({ box: root, toc: [] });
      pieces.forEach((p) => {
        const len = p.box.textContent.trim().length;
        const hasImage = Boolean(p.box.querySelector('img'));
        if (!len && !hasImage && !p.toc.length) return;
        units.push({ html: p.box.innerHTML, len: p.box.textContent.length, words: len, hasImage, toc: p.toc, path: page.path });
      });
    });

    const chapters = [];
    let carry = null; // "Part One" or "Book I" pages with only a heading join the chapter that follows
    units.forEach((u, i) => {
      let unit = u;
      if (carry) {
        unit = { html: carry.html + '\n' + u.html, len: carry.len + 1 + u.len, words: carry.words + u.words, hasImage: u.hasImage, toc: carry.toc.concat(u.toc), paths: carry.paths.concat(u.path) };
        carry = null;
      } else {
        unit = Object.assign({ paths: [u.path] }, u);
      }
      const next = units[i + 1];
      const lastToc = unit.toc.length ? toc[unit.toc[unit.toc.length - 1]] : null;
      const nextToc = next && next.toc.length ? toc[next.toc[0]] : null;
      if (u.words < 200 && !u.hasImage && lastToc && nextToc && nextToc.depth > lastToc.depth) {
        carry = unit;
        return;
      }
      const prev = chapters[chapters.length - 1];
      if (!unit.toc.length && prev && prev.len + unit.len < MAX_JOINED && toc.length > 1) {
        prev.html += '\n' + unit.html;
        prev.len += 1 + unit.len;
        prev.paths = prev.paths.concat(unit.paths);
        return;
      }
      chapters.push(unit);
    });
    if (carry) chapters.push(carry);

    const contents = [];
    const bookTitle = one('title') || 'Untitled book';
    const parents = [];
    chapters.forEach((ch, c) => {
      ch.toc.forEach((t) => {
        const e = toc[t];
        parents.length = e.depth;
        parents[e.depth] = e.title;
        const spoken = (s) => (/^[ivxlcdm\d]+\.?$/i.test(s) ? 'Chapter ' + s : s);
        const parent = parents.slice(0, e.depth).filter(Boolean).pop();
        ch.title = spoken(e.title);
        ch.label = parent && titleKey(parent) !== titleKey(bookTitle) ? parent + ', ' + ch.title : ch.title;
        contents.push({ title: ch.title, depth: e.depth, c, aid: e.frag ? e.path + '#' + e.frag : '' });
      });
      if (!ch.title) {
        const box = new DOMParser().parseFromString(ch.html, 'text/html');
        const h = box.querySelector('h1,h2,h3');
        const name = h && h.textContent.replace(/\s+/g, ' ').trim().slice(0, 90);
        ch.title = ch.label = name || (c === 0 ? 'Opening pages' : 'Section ' + (c + 1));
        if (toc.length < 2) contents.push({ title: ch.title, depth: 0, c, aid: '' });
      }
    });
    if (toc.length >= 2 && chapters[0] && !chapters[0].toc.length) contents.unshift({ title: chapters[0].title, depth: 0, c: 0, aid: '' });

    /* Where footnotes and cross-references lead */
    const wanted = new Set();
    chapters.forEach((ch) => { for (const m of ch.html.matchAll(/data-goto="([^"]*)"/g)) wanted.add(m[1]); });
    const links = {};
    chapters.forEach((ch, c) => {
      for (const m of ch.html.matchAll(/data-aid="([^"]*)"/g)) if (wanted.has(m[1])) links[m[1]] = c;
      ch.paths.forEach((p) => { const k = p.replace(/&/g, '&amp;') + '#'; if (wanted.has(k) && !(k in links)) links[k] = c; });
    });
    const plain = {};
    Object.keys(links).forEach((k) => { plain[k.replace(/&amp;/g, '&')] = links[k]; });

    return {
      title: bookTitle,
      author,
      lang: one('language'),
      cover,
      contents,
      links: plain,
      chapters: chapters.map((ch) => ({ title: ch.title, label: ch.label, html: ch.html, len: ch.len }))
    };
  }

  function readImages(buffer, paths) {
    const want = new Set(paths);
    return window.fflate.unzipSync(new Uint8Array(buffer), { filter: (f) => want.has(f.name) });
  }

  /* ---------------- Finding Kindle passages inside a book's own text ---------------- */

  function indexText(text) {
    let letters = '';
    const at = [];
    const chunks = [];
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (/[\p{L}\p{N}\p{M}]/u.test(c) || (c >= '\ud800' && c <= '\udfff')) {
        const low = c.toLowerCase();
        for (let k = 0; k < low.length; k++) { chunks.push(low[k]); at.push(i); }
      }
    }
    letters = chunks.join('');
    return { text, letters, at };
  }

  function findPassage(index, passage) {
    const want = lettersOnly(passage);
    if (want.length < 12) return null;
    let from = index.letters.indexOf(want);
    let to = from + want.length - 1;
    if (from < 0 && want.length >= 90) {
      // Editions differ by a word here and there: match how it begins and how it ends
      from = index.letters.indexOf(want.slice(0, 40));
      if (from < 0) return null;
      const tail = index.letters.indexOf(want.slice(-40), from);
      const span = tail + 40 - from;
      if (tail < 0 || span < want.length * 0.85 || span > want.length * 1.15) return null;
      to = tail + 39;
    }
    if (from < 0) return null;
    const start = index.at[from];
    let end = index.at[to] + 1;
    if (/[.!?…,;:।]/.test(passage.trim().slice(-1)) || /[”’"']/.test(passage.trim().slice(-1))) {
      const more = index.text.slice(end).match(/^[.!?…,;:।”’"']+/);
      if (more) end += more[0].length;
    }
    return { start, end };
  }

  // Gives each unplaced highlight its chapter and exact spot. Returns how many were found.
  function placeHighlights(highlights, chapters) {
    const todo = highlights.filter((h) => typeof h.chapter !== 'number' && h.text);
    if (!todo.length) return 0;
    let placed = 0;
    chapters.forEach((ch, c) => {
      const left = todo.filter((h) => typeof h.chapter !== 'number');
      if (!left.length) return;
      const box = document.createElement('template');
      box.innerHTML = ch.html;
      const index = indexText(box.content.textContent);
      left.forEach((h) => {
        const spot = findPassage(index, h.text);
        if (!spot) return;
        h.chapter = c;
        h.chapterTitle = ch.label;
        h.start = spot.start;
        h.at = index.text.slice(spot.start, spot.end);
        h.prefix = index.text.slice(Math.max(0, spot.start - 32), spot.start);
        h.suffix = index.text.slice(spot.end, spot.end + 32);
        placed++;
      });
    });
    return placed;
  }

  // The words of a passage as this text prints them: KOReader joins paragraphs and tidies spaces
  function passageIn(text, passage) {
    const spot = findPassage(indexText(text), passage);
    return spot ? text.slice(spot.start, spot.end) : '';
  }

  /* ---------------- Passages sent by the Steep plugin for KOReader (koreader/steep.koplugin) ---------------- */

  function koreaderColor(name) {
    if (/olive|green/.test(name || '')) return 'green';
    if (/cyan|blue/.test(name || '')) return 'blue';
    if (/red|orange|purple|pink/.test(name || '')) return 'pink';
    return 'yellow';
  }

  /* Adds what is new to target.highlights and returns how many rows changed.
     h.k is the moment a passage was marked on the device. It stays the same when the passage or its note is edited there.
     Nothing is ever removed here, and what was removed in Steep stays removed. */
  function takeKoreader(target, sent, now) {
    const list = Array.isArray(target.highlights) ? target.highlights : (target.highlights = []);
    const removed = target.removed || {};
    let changed = 0;
    (Array.isArray(sent) ? sent : []).slice(0, 20000).forEach((h, i) => {
      const text = squash(h && h.text);
      const key = String((h && h.k) || '');
      const letters = lettersOnly(text);
      if (!text || !key || removed['ko:' + key]) return;
      const id = 'hl-k-' + hash(letters || text); // the same as for an imported file, so neither way makes a second copy
      const note = squash(h.note);
      if (h.id) {
        // One of Steep's own, changed on the device. Taken over unless it was changed or removed here meanwhile
        const mine = list.find((x) => x.id === h.id);
        const was = h.was || {};
        if (!mine) return;
        let news = false;
        const noteNow = String(h.note || '').trim();
        if (squash(mine.note) === squash(was.note) && squash(noteNow) !== squash(mine.note)) {
          if (noteNow) mine.note = noteNow; else delete mine.note;
          mine.noteUpdatedAt = now;
          news = true;
        }
        if (lettersOnly(was.text) !== letters && lettersOnly(mine.text) === lettersOnly(was.text)) {
          ['chapter', 'chapterTitle', 'start', 'at', 'prefix', 'suffix'].forEach((k) => delete mine[k]);
          mine.text = text;
          news = true;
        }
        if (news) { mine.updatedAt = now; changed++; }
        return;
      }
      const row = list.find((x) => x.ko === key) || list.find((x) => x.id === id || (letters && lettersOnly(x.text) === letters));
      if (!row) {
        if (removed[id]) return;
        const fresh = { id, text, color: koreaderColor(h.color), from: 'koreader', ko: key, createdAt: Number(h.when) || now + i, updatedAt: now };
        if (note) fresh.note = note;
        if (Number(h.page)) fresh.page = Number(h.page);
        if (h.chapter) fresh.section = oneLine(h.chapter).slice(0, 300);
        list.push(fresh);
        changed++;
        return;
      }
      let touched = false;
      if (!row.ko) { row.ko = key; touched = true; }
      if (row.from === 'koreader' && lettersOnly(row.text) !== letters) {
        // The passage was made longer or shorter on the device: find its place again
        ['chapter', 'chapterTitle', 'start', 'at', 'prefix', 'suffix'].forEach((k) => delete row[k]);
        row.text = text;
        touched = true;
      }
      if (note !== (row.note || '') && !row.noteUpdatedAt && // not written or cleared in Steep
          (note || row.from === 'koreader')) {
        if (note) row.note = note; else delete row.note;
        touched = true;
      }
      if (touched) { row.updatedAt = now; changed++; }
    });
    return changed;
  }

  /* ---------------- Kindle exports ---------------- */

  function kindleColor(name) {
    const c = String(name || '').toLowerCase();
    if (/pink|orange|red/.test(c)) return 'pink';
    if (/blue/.test(c)) return 'blue';
    if (/green/.test(c)) return 'green';
    return 'yellow';
  }

  const squash = (s) => String(s || '').replace(/[\u00ad\u200b\ufeff]/g, '').replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  const oneLine = (s) => squash(s).replace(/\s+/g, ' ');

  // Notes belong to the passage they were written on
  function attachNote(list, note, loc, page) {
    const hit = list.slice().reverse().find((h) => !h.bare && (
      (loc && h.loc && loc >= h.loc && loc <= (h.locEnd || h.loc)) || (!loc && page && h.page === page)));
    if (hit) hit.note = hit.note ? hit.note + '\n' + note : note;
    else list.push({ text: 'Note without a highlighted passage', note, loc, page, color: 'yellow', bare: true });
  }

  // The file made by the Kindle app: Notebook > Share > Export
  function parseKindleAppHtml(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const parts = Array.from(doc.querySelectorAll('.bookTitle, .authors, .sectionHeading, .noteHeading, .noteText'));
    if (!doc.querySelector('.bookTitle') || !doc.querySelector('.noteHeading')) return null;
    const own = (el) => {
      const copy = el.cloneNode(true);
      copy.querySelectorAll('.noteText, .noteHeading, .sectionHeading').forEach((n) => n.remove());
      return copy.textContent;
    };
    const book = { title: '', author: '', highlights: [] };
    let section = '', head = null;
    parts.forEach((el) => {
      if (el.classList.contains('bookTitle')) book.title = oneLine(own(el));
      else if (el.classList.contains('authors')) book.author = tidyAuthor(own(el));
      else if (el.classList.contains('sectionHeading')) section = oneLine(own(el));
      else if (el.classList.contains('noteHeading')) {
        const text = oneLine(own(el));
        const num = (re) => { const m = text.match(re); return m ? Number(m[1].replace(/,/g, '')) : undefined; };
        const color = el.querySelector('[class*="highlight_"]');
        head = {
          kind: /^bookmark/i.test(text) ? 'bookmark' : /^note\b/i.test(text) ? 'note' : 'highlight',
          loc: num(/(?:location|loc\.?)\s*([\d,]+)/i), page: num(/page\s*([\d,]+)/i), section,
          color: kindleColor(color ? color.className : text.slice(0, 40))
        };
      } else if (head) {
        const text = squash(own(el));
        const h = head;
        head = null;
        if (!text || h.kind === 'bookmark') return;
        const last = book.highlights[book.highlights.length - 1];
        if (h.kind === 'highlight') book.highlights.push({ text, loc: h.loc, page: h.page, section: h.section, color: h.color });
        else if (last && !last.bare && ((h.loc && h.loc === last.loc) || (!h.loc && h.page === last.page))) last.note = last.note ? last.note + '\n' + text : text;
        else attachNote(book.highlights, text, h.loc, h.page);
      }
    });
    return book.title ? [book] : null;
  }

  // "My Clippings.txt" from a Kindle device
  // KOReader writes the same kind of file, with a small h in "Your highlight" and never a location
  const KOREADER_LINE = /^- Your (highlight|note) on page .*? \| Added on /;
  function parseClippings(text) {
    if (!/={10}/.test(text)) return null;
    const books = new Map();
    text.replace(/^\ufeff/, '').split(/\r?\n?={10}\r?\n?/).forEach((block) => {
      const lines = block.replace(/\ufeff/g, '').split(/\r?\n/);
      while (lines.length && !lines[0].trim()) lines.shift();
      if (lines.length < 3) return;
      const m = lines[0].trim().match(/^(.*?)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*$/);
      const title = oneLine(m ? m[1] : lines[0]);
      const author = m ? tidyAuthor(m[2]) : '';
      const meta = lines[1];
      const body = squash(lines.slice(2).join('\n'));
      if (!title || !body || /bookmark/i.test(meta) || /clipping limit/i.test(body)) return;
      const span = meta.match(/(?:location|loc\.?|position)\s*([\d,]+)(?:\s*[-–]\s*([\d,]+))?/i);
      const page = meta.match(/page\s*([\d,]+)/i);
      const loc = span ? Number(span[1].replace(/,/g, '')) : undefined;
      let locEnd = span && span[2] ? Number(span[2].replace(/,/g, '')) : loc;
      if (loc && locEnd < loc) locEnd = Number(String(loc).slice(0, String(loc).length - String(locEnd).length) + locEnd); // "1406-08"
      const when = Date.parse((meta.match(/added on\s+(?:\w+,\s*)?(.*)$/i) || [])[1] || '') || undefined;
      const key = title + '|' + author;
      if (!books.has(key)) books.set(key, { title, author, highlights: [], notes: [] });
      const book = books.get(key);
      const ko = meta.match(KOREADER_LINE);
      if (ko) {
        book.from = 'koreader';
        // A note always comes straight after its passage and carries the same time
        if (ko[1] === 'note') {
          const mine = book.last && book.last.when === when ? book.last : null;
          if (mine) mine.note = body;
          else attachNote(book.highlights, body, undefined, page ? Number(page[1].replace(/,/g, '')) : undefined);
          return;
        }
        const row = { text: body, page: page ? Number(page[1].replace(/,/g, '')) : undefined, color: 'yellow', when };
        // The same passage again, from a later export into the same file: the later one is the current one
        const same = book.highlights.findIndex((x) => (when && x.when === when) || lettersOnly(x.text) === lettersOnly(body));
        if (same >= 0) book.highlights[same] = row;
        else book.highlights.push(row);
        book.last = row;
        return;
      }
      if (/\bnote\b/i.test(meta)) {
        book.notes.push({ body, loc, page: page ? Number(page[1].replace(/,/g, '')) : undefined });
        return;
      }
      const h = { text: body, loc, locEnd, page: page ? Number(page[1].replace(/,/g, '')) : undefined, color: 'yellow', when };
      // Adjusting a highlight on the device leaves the older version in the file: keep the latest
      const a = lettersOnly(body);
      const old = book.highlights.findIndex((x) => {
        if (loc && x.loc && (loc > x.locEnd || locEnd < x.loc)) return false;
        const b = lettersOnly(x.text);
        return a.includes(b) || b.includes(a);
      });
      if (old >= 0) book.highlights[old] = h;
      else book.highlights.push(h);
    });
    books.forEach((b) => { b.notes.forEach((n) => attachNote(b.highlights, n.body, n.loc, n.page)); delete b.notes; delete b.last; });
    const list = Array.from(books.values()).filter((b) => b.highlights.length);
    return list.length ? list : null;
  }

  // What the "Kindle to Steep" bookmark gathers
  function parseCollected(data) {
    if (!data || data.steepKindle !== 1 || !Array.isArray(data.books)) return null;
    const list = data.books.slice(0, 5000).map((b) => ({
      title: oneLine(b.title).slice(0, 500),
      author: tidyAuthor(b.author).slice(0, 300),
      coverUrl: /^https:\/\/[a-z0-9.-]+\.(media-amazon|ssl-images-amazon|images-amazon)\.com\//i.test(b.cover || '') ? String(b.cover) : '',
      highlights: (Array.isArray(b.highlights) ? b.highlights : []).slice(0, 20000).map((h) => ({
        text: squash(h.text) || 'Note without a highlighted passage',
        note: squash(h.note),
        bare: !squash(h.text),
        loc: Number(h.loc) || undefined,
        page: Number(h.page) || undefined,
        color: kindleColor(h.color)
      })).filter((h) => !h.bare || h.note)
    })).filter((b) => b.title && b.highlights.length);
    return list.length ? list : null;
  }

  function parseKindle(text) {
    const t = String(text || '').trim();
    if (t[0] === '{') {
      try { return parseCollected(JSON.parse(t)); } catch (err) { return null; }
    }
    if (/noteHeading/.test(t)) return parseKindleAppHtml(t);
    return parseClippings(t);
  }

  /* Runs on Amazon's own "Your notes and highlights" page when the bookmark is clicked.
     It must stand alone: it is turned into text and saved inside the bookmark. */
  function kindleCollector(steepUrl) {
    if (!/(^|\.)amazon\.[a-z.]+$/.test(location.hostname) || !/notebook/.test(location.pathname)) {
      alert('Open your Kindle notes page first (read.amazon.in/notebook or read.amazon.com/notebook), then click this bookmark again.');
      return;
    }
    var old = document.getElementById('steep-kindle');
    if (old) old.remove();
    var host = document.createElement('div');
    host.id = 'steep-kindle';
    host.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;width:320px;padding:18px;border-radius:14px;background:#faf9f6;color:#1c1917;border:1px solid #d6cfc2;box-shadow:0 12px 40px rgba(0,0,0,.25);font:14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif';
    function line(css, text) { var d = document.createElement('div'); d.style.cssText = css; d.textContent = text; host.appendChild(d); return d; }
    line('font-weight:600;font-size:15px;margin-bottom:4px', 'Kindle to Steep');
    var status = line('color:#57534e', 'Finding your books...');
    document.body.appendChild(host);
    function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    function clean(el) { return el ? el.textContent.replace(/[ \t\n\r]+/g, ' ').trim() : ''; }
    function books() { return document.querySelectorAll('.kp-notebook-library-each-book'); }

    async function run() {
      // Amazon adds more books as the list is scrolled
      var still = 0, seen = books().length;
      for (var i = 0; i < 60 && still < 3 && seen >= 40; i++) {
        var last = books()[books().length - 1];
        for (var p = last && last.parentElement; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 4) { p.scrollTop = p.scrollHeight; p.dispatchEvent(new Event('scroll')); }
        await wait(900);
        var now = books().length;
        still = now === seen ? still + 1 : 0;
        seen = now;
        status.textContent = 'Finding your books... ' + seen;
      }
      var shelf = Array.from(books()), out = [], total = 0, hidden = 0, failed = [];
      for (var b = 0; b < shelf.length; b++) {
        var el = shelf[b], img = el.querySelector('img');
        var book = { asin: el.id, title: clean(el.querySelector('h2')), author: clean(el.querySelector('p')).replace(/^[^:]{1,20}:\s*/, ''), cover: img ? img.src : '', highlights: [] };
        status.textContent = 'Reading ' + (b + 1) + ' of ' + shelf.length + ': ' + book.title;
        try {
          var token = '', limit = '', pages = 0, tokens = {};
          do {
            var res = await fetch('/notebook?asin=' + encodeURIComponent(el.id) + '&contentLimitState=' + encodeURIComponent(limit) + '&token=' + encodeURIComponent(token), { credentials: 'include' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            var doc = new DOMParser().parseFromString(await res.text(), 'text/html');
            doc.querySelectorAll('.a-row.a-spacing-base').forEach(function (row) {
              var h = row.querySelector('#highlight'), n = row.querySelector('#note'), box = row.querySelector('.kp-notebook-highlight');
              var loc = row.querySelector('#kp-annotation-location');
              if (!h && !n) return;
              if (n) n.querySelectorAll('br').forEach(function (x) { x.replaceWith('\n'); });
              var text = clean(h), note = n ? n.textContent.trim() : '';
              if (!text && !note) { hidden++; return; }
              var head = clean(row.querySelector('#annotationHighlightHeader') || row.querySelector('#annotationNoteHeader'));
              var page = head.match(/page\D*([\d,]+)/i);
              book.highlights.push({ text: text, note: note, loc: loc ? loc.value : '', page: page ? page[1].replace(/,/g, '') : '', color: ((box && box.className.match(/kp-notebook-highlight-(\w+)/)) || [])[1] || '' });
            });
            var next = doc.querySelector('.kp-notebook-annotations-next-page-start'), lim = doc.querySelector('.kp-notebook-content-limit-state');
            token = next ? next.value : '';
            limit = lim ? lim.value : '';
            if (tokens[token]) token = '';
            tokens[token] = 1;
          } while (token && ++pages < 200);
        } catch (err) { failed.push(book.title); }
        total += book.highlights.length;
        if (book.highlights.length) out.push(book);
        await wait(120);
      }
      if (!total) {
        status.textContent = shelf.length ? 'No highlights could be read. Amazon may have changed this page.' : 'No books found here. Make sure you are signed in and your books show on the left.';
        return;
      }
      status.textContent = total + ' highlights from ' + out.length + ' books are ready.' + (hidden ? ' ' + hidden + ' more are hidden by publisher limits.' : '') + (failed.length ? ' Could not read: ' + failed.join(', ') + '.' : '');
      var data = { steepKindle: 1, books: out }, origin = new URL(steepUrl).origin;
      function button(text, main, fn) {
        var x = document.createElement('button');
        x.textContent = text;
        x.style.cssText = 'display:block;width:100%;margin-top:10px;padding:10px;border-radius:9px;cursor:pointer;font:600 14px -apple-system,Segoe UI,Roboto,sans-serif;border:1px solid ' + (main ? '#b45309;background:#b45309;color:#fff' : '#d6cfc2;background:#fff;color:#1c1917');
        x.onclick = fn;
        host.appendChild(x);
      }
      button('Send to Steep', true, function () {
        var win = window.open(steepUrl + '#kindle', '_blank'), done = false, tries = 0;
        window.addEventListener('message', function (e) {
          if (e.origin === origin && e.data === 'steep-kindle-received') { done = true; status.textContent = 'Sent. Finish the import in the Steep tab.'; }
        });
        (function push() {
          if (done) return;
          if (!win || tries++ > 60) { status.textContent = 'Steep did not answer. Use "Save as a file" and choose that file in Steep under Books, Kindle.'; return; }
          try { win.postMessage({ type: 'steep-kindle', data: data }, origin); } catch (err) { /* still loading */ }
          setTimeout(push, 500);
        })();
      });
      button('Save as a file', false, function () {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
        a.download = 'kindle-highlights.json';
        a.click();
      });
      button('Close', false, function () { host.remove(); });
    }
    run().catch(function (err) { status.textContent = 'Something went wrong: ' + err.message; });
  }

  function kindleBookmark(steepUrl) {
    return 'javascript:' + encodeURIComponent('(' + kindleCollector.toString().replace(/^\s*\/\/.*$/gm, '').replace(/\n\s+/g, '\n') + ')(' + JSON.stringify(steepUrl) + ')');
  }

  /* ---------------- Free classics (Standard Ebooks, public domain) ---------------- */

  const CLASSICS = [
    ['fyodor-dostoevsky_the-brothers-karamazov_constance-garnett', 'The Brothers Karamazov', 'Fyodor Dostoevsky'],
    ['charlotte-bronte_jane-eyre', 'Jane Eyre', 'Charlotte Brontë'],
    ['emily-bronte_wuthering-heights', 'Wuthering Heights', 'Emily Brontë'],
    ['fyodor-dostoevsky_crime-and-punishment_constance-garnett', 'Crime and Punishment', 'Fyodor Dostoevsky'],
    ['fyodor-dostoevsky_notes-from-underground_constance-garnett', 'Notes from Underground', 'Fyodor Dostoevsky'],
    ['leo-tolstoy_anna-karenina_constance-garnett', 'Anna Karenina', 'Leo Tolstoy'],
    ['anne-bronte_the-tenant-of-wildfell-hall', 'The Tenant of Wildfell Hall', 'Anne Brontë'],
    ['ivan-turgenev_fathers-and-children_constance-garnett', 'Fathers and Children', 'Ivan Turgenev'],
    ['anton-chekhov_short-fiction_constance-garnett', 'Short Fiction', 'Anton Chekhov'],
    ['gustave-flaubert_madame-bovary_eleanor-marx-aveling', 'Madame Bovary', 'Gustave Flaubert'],
    ['george-eliot_middlemarch', 'Middlemarch', 'George Eliot'],
    ['charles-dickens_great-expectations', 'Great Expectations', 'Charles Dickens']
  ].map(([repo, title, author]) => ({ repo, title, author }));

  async function searchClassics(query) {
    const words = query.replace(/[^\p{L}\p{N}\s'’-]/gu, ' ').trim();
    const res = await fetch('https://api.github.com/search/repositories?per_page=30&q=' + encodeURIComponent('org:standardebooks in:name,description ' + words));
    if (res.status === 403 || res.status === 429) throw new Error('Too many searches at once. Wait a minute and try again.');
    if (!res.ok) throw new Error('Search is not available right now.');
    const data = await res.json();
    return (data.items || []).map((r) => {
      const m = String(r.description || '').match(/edition of (.+?),? by (.+?)\.?$/i);
      return m && r.name.includes('_') ? { repo: r.name, title: m[1], author: m[2] } : null;
    }).filter(Boolean);
  }

  async function fetchClassic(repo, onProgress) {
    if (!/^[a-z0-9_.-]+$/i.test(repo)) throw new Error('Unknown book.');
    const bases = ['https://cdn.jsdelivr.net/gh/standardebooks/' + repo + '@master/src/epub/', 'https://raw.githubusercontent.com/standardebooks/' + repo + '/master/src/epub/'];
    const get = async (path) => {
      for (const base of bases) {
        try {
          const res = await fetch(base + path);
          if (res.ok) return new Uint8Array(await res.arrayBuffer());
        } catch (err) { /* try the other address */ }
      }
      throw new Error('Could not download the whole book. Check your connection and try again.');
    };
    const opf = await get('content.opf');
    const wanted = byName(parseXml(new TextDecoder().decode(opf)), 'item')
      .map((i) => i.getAttribute('href')).filter((h) => h && !/\.(css|otf|ttf|woff2?)$/i.test(h));
    const files = {
      mimetype: [new TextEncoder().encode('application/epub+zip'), { level: 0 }],
      'META-INF/container.xml': new TextEncoder().encode('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="epub/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
      'epub/content.opf': opf
    };
    let done = 0;
    const queue = wanted.slice();
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (queue.length) {
        const path = queue.shift();
        files['epub/' + path] = await get(path);
        done++;
        if (onProgress) onProgress(done / wanted.length);
      }
    }));
    return window.fflate.zipSync(files, { level: 6, mtime: new Date('2020-01-01') }).buffer;
  }

  /* ---------------- Joining two copies of a book (devices, tabs, imports) ---------------- */

  const stamp = (h) => h.updatedAt || h.createdAt || 0;

  function mergeBooks(a, b) {
    if (!a) return b;
    if (!b) return a;
    const [older, newer] = (a.updatedAt || 0) > (b.updatedAt || 0) ? [b, a] : [a, b];
    if (older.deleted || newer.deleted) return newer;
    const out = Object.assign({}, older, newer);
    out.removed = Object.assign({}, older.removed, newer.removed);
    const all = new Map();
    [older, newer].forEach((book) => (book.highlights || []).forEach((h) => {
      const other = all.get(h.id);
      if (!other) { all.set(h.id, h); return; }
      const [low, top] = stamp(other) > stamp(h) ? [h, other] : [other, h];
      const spot = typeof top.chapter !== 'number' && typeof low.chapter === 'number'
        ? { chapter: low.chapter, chapterTitle: low.chapterTitle, start: low.start, at: low.at, prefix: low.prefix, suffix: low.suffix } : null;
      all.set(h.id, spot ? Object.assign({}, top, spot) : top);
    }));
    out.highlights = Array.from(all.values()).filter((h) => !out.removed[h.id]);
    out.pos = ((older.pos || {}).t || 0) > ((newer.pos || {}).t || 0) ? older.pos : newer.pos || older.pos;
    // Bookmarks and words: each keeps its latest state, so one removed on either device stays removed
    ['bookmarks', 'words'].forEach((k) => {
      if (!older[k] && !newer[k]) return;
      out[k] = Object.assign({}, older[k]);
      Object.entries(newer[k] || {}).forEach(([id, m]) => { if (!out[k][id] || (m.u || 0) >= (out[k][id].u || 0)) out[k][id] = m; });
    });
    if (older.kobo || newer.kobo) out.kobo = Array.from(new Set([].concat(older.kobo || [], newer.kobo || [])));
    out.cover = newer.cover || older.cover || '';
    out.coverUrl = newer.coverUrl || older.coverUrl || '';
    out.file = newer.file || older.file || null;
    if (out.file && older.file && newer.file && older.file.hash === newer.file.hash) out.file = Object.assign({}, newer.file, { up: Boolean(newer.file.up || older.file.up) });
    return out;
  }

  const bookmarksOf = (book) => Object.values(book.bookmarks || {}).filter((m) => !m.off).sort((a, b) => a.c - b.c || a.start - b.start);

  /* ----- My words: words looked up while reading, kept with their book. Shown by pencil-mywords.js ----- */
  const wordsOf = (book) => Object.values(book.words || {}).filter((x) => !x.off);

  // looked: what findMeaning() returned. where: { s: sentence, c, start } in a book, { s, page } in a PDF, and place, its name
  function keepWord(book, text, looked, where) {
    const now = Date.now();
    const base = looked.path[looked.path.length - 1];
    const id = 'w:' + base.toLowerCase();
    const old = (book.words || {})[id];
    const cut = (t, n) => (t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '…' : t);
    const m = looked.text ? cut(looked.text, 220)
      : looked.found.groups.slice(0, 2).map((g) => g.part + ': ' + g.senses.slice(0, 2).map((d) => cut(d.text, 140).replace(/[.;]$/, '')).join('; ')).join('\n');
    // Looked up again: not known yet, so it is due for revision at once. The first sentence is kept.
    const row = old && !old.off ? Object.assign({}, old, { n: (old.n || 1) + 1, lv: 0, due: now, t: now, u: now })
      : Object.assign({ id, w: text, b: base, m, n: 1, lv: 0, due: now, t: now, u: now }, where, { s: cut(where.s || '', 420) });
    book.words = Object.assign({}, book.words, { [id]: row });
    return id;
  }

  /* ----- The text around a note, shown in both readers' Notes ----- */
  // Every word under root with its place in the text; "first" marks the start of a paragraph
  function wordsIn(root) {
    const words = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let text = '', cur = null, box = null, first = true, n;
    const close = () => { if (cur) words.push(cur); cur = null; };
    while ((n = walk.nextNode())) {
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
    return { text, words };
  }
  const ends = (w) => /[.!?।]["”’')\]]*$/.test(w.t) && !/^["“‘(]*(Mr|Mrs|Ms|Dr|St|Prof|No|vs|[A-Z])\.$/.test(w.t);
  // What stands around words a to b in their paragraph: the rest of their sentences and one more on each side
  function around(words, a, b, most = 30) {
    let i = a, j = b, full = 0;
    while (i > 0 && a - i < most && !words[i].first && !(ends(words[i - 1]) && full++)) i--;
    full = 0;
    while (j < words.length - 1 && j - b < most && !words[j + 1].first && !(ends(words[j]) && full++)) j++;
    const text = (x, y) => words.slice(x, y).map((w) => w.t).join(' ');
    return { before: (i > 0 && i < a && !words[i].first && !ends(words[i - 1]) ? '…' : '') + text(i, a), after: text(b + 1, j + 1) + (j > b && j < words.length - 1 && !words[j + 1].first && !ends(words[j]) ? '…' : '') };
  }

  window.SteepBooks = { wordsIn, ends, around, wordsOf, keepWord, bookmarksOf, hash, titleKey, sameAuthor, lettersOnly, openEpub, readImages, placeHighlights, parseKindle, parseCollected, kindleBookmark, CLASSICS, searchClassics, fetchClassic, mergeBooks, passageIn, takeKoreader };
})();
