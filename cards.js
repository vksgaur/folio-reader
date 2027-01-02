/* Cards: a highlight as a picture to share. Everything is drawn on this device; nothing is uploaded.
   Three looks: "spine", a book on a shelf; "page", the passage as it stands on its page; "poster", large type.
   Each book brings its own colour, taken from its cover.
   Used by index.html through SteepCards.open(). Fonts: fonts/OFL.txt. */
(function () {
  'use strict';

  /* ---------- Type: every family has Latin and Devanagari, so Hindi and English can share a line ---------- */
  const LATIN = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-200B, U+200E-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
  const LATIN_EXT = 'U+0100-0130, U+0132-0151, U+0154-02BA, U+02BD-02C5, U+02C7-02D9, U+02DB, U+02DD-02FF, U+1E00-1E9F, U+1EF2-1EFF, U+20A0-20A7, U+20AA-20AB, U+20AD-20B8';
  const NAGARI = 'U+0900-097F, U+1CD0-1CF9, U+200C-200D, U+20A8, U+20B9, U+25CC, U+A830-A839, U+A8E0-A8FF';
  const FACES = [
    ['Card Text', 'alegreya-latin-500-normal', LATIN], ['Card Text', 'alegreya-latin-ext-500-normal', LATIN_EXT], ['Card Text', 'tiro-devanagari-hindi-devanagari-400-normal', NAGARI],
    ['Card Note', 'alegreya-latin-500-italic', LATIN], ['Card Note', 'tiro-devanagari-hindi-devanagari-400-italic', NAGARI],
    ['Card Name', 'khand-latin-600-normal', LATIN], ['Card Name', 'khand-latin-ext-600-normal', LATIN_EXT], ['Card Name', 'khand-devanagari-600-normal', NAGARI],
    ['Card Poster', 'rozha-one-latin-400-normal', LATIN], ['Card Poster', 'rozha-one-latin-ext-400-normal', LATIN_EXT], ['Card Poster', 'rozha-one-devanagari-400-normal', NAGARI]
  ];
  let facesAdded = false;
  function loadType(words) {
    if (!facesAdded) {
      facesAdded = true;
      FACES.forEach(([family, file, unicodeRange]) => document.fonts.add(new FontFace(family, 'url(fonts/' + file + '.woff2)', { unicodeRange })));
    }
    // Only the files that these words need are fetched
    return Promise.all(['Card Text', 'Card Note', 'Card Name', 'Card Poster'].map((f) => document.fonts.load('40px "' + f + '"', words || 'a').catch(() => null)));
  }
  const font = (size, family) => Math.round(size * 10) / 10 + 'px "' + family + '", ' + (family === 'Card Name' ? '"Steep Devanagari Sans", sans-serif' : '"Steep Devanagari Serif", Georgia, serif');

  /* ---------- Colour, in OKLCH so that lightness means the same for every hue ---------- */
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  function rgbOf(L, C, H) {
    const a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  }
  function oklch(L, C, H, alpha = 1) {
    let rgb = rgbOf(L, C, H);
    while (C > 0.004 && rgb.some((x) => x < -0.001 || x > 1.001)) { C *= 0.94; rgb = rgbOf(L, C, H); }
    const out = rgb.map((x) => { const v = clamp(x, 0, 1); return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)); });
    return 'rgba(' + out.join(',') + ',' + alpha + ')';
  }
  function toOklch(r, g, b) {
    const f = (x) => { x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
    const R = f(r), G = f(g), B = f(b);
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, q = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(a, q), ((Math.atan2(q, a) * 180) / Math.PI + 360) % 360];
  }
  const INKS = [
    { id: 'indigo', name: 'Indigo', L: 0.37, C: 0.115, H: 268 }, { id: 'madder', name: 'Madder', L: 0.43, C: 0.145, H: 20 },
    { id: 'bottle', name: 'Bottle green', L: 0.38, C: 0.075, H: 163 }, { id: 'haldi', name: 'Haldi', L: 0.79, C: 0.155, H: 80 },
    { id: 'peacock', name: 'Peacock', L: 0.45, C: 0.09, H: 218 }, { id: 'jamun', name: 'Jamun', L: 0.34, C: 0.105, H: 335 }, { id: 'slate', name: 'Slate', L: 0.35, C: 0.018, H: 250 }
  ];
  // Soft grounds with dark type. "deep" is how strong the same hue is where it has to be read
  const SOFTS = [
    { id: 'white', name: 'White', L: 0.985, C: 0.003, H: 90, deep: 0.02 }, { id: 'ivory', name: 'Ivory', L: 0.95, C: 0.024, H: 92, deep: 0.055 },
    { id: 'sepia', name: 'Sepia', L: 0.875, C: 0.05, H: 78, deep: 0.075 }, { id: 'peach', name: 'Peach', L: 0.9, C: 0.04, H: 55, deep: 0.1 },
    { id: 'rose', name: 'Rose', L: 0.89, C: 0.031, H: 14, deep: 0.1 }, { id: 'lavender', name: 'Lavender', L: 0.88, C: 0.032, H: 300, deep: 0.1 },
    { id: 'sky', name: 'Sky', L: 0.895, C: 0.031, H: 236, deep: 0.09 }, { id: 'pista', name: 'Pistachio', L: 0.9, C: 0.042, H: 142, deep: 0.075 }, { id: 'butter', name: 'Butter', L: 0.93, C: 0.062, H: 97, deep: 0.08 }
  ];
  const soften = (ink) => ({ id: 'soft-' + ink.id, name: ink.id === 'cover' ? 'From the cover, soft' : 'Soft ' + ink.name.toLowerCase(), L: 0.89, C: clamp(ink.C * 0.3, 0.006, 0.042), H: ink.H, deep: clamp(ink.C, 0.015, 0.1) });
  const inkForTitle = (title) => { let n = 7; for (const ch of String(title)) n = (n * 31 + ch.codePointAt(0)) >>> 0; return INKS[n % INKS.length]; };

  // The colour a cover is remembered by: its most present real colour, made deep enough to carry a title
  function inkFromCover(src) {
    return new Promise((done) => {
      if (!/^data:image\//.test(src || '')) { done(null); return; }
      const img = new Image();
      img.onerror = () => done(null);
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = 48; c.height = 72;
          const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 48, 72);
          const d = x.getImageData(0, 0, 48, 72).data, bins = Array.from({ length: 24 }, () => ({ w: 0, L: 0, C: 0, a: 0, b: 0 }));
          let light = 0, n = 0;
          for (let i = 0; i < d.length; i += 4) {
            const [L, C, H] = toOklch(d[i], d[i + 1], d[i + 2]); light += L; n++;
            if (C < 0.036 || L < 0.12 || L > 0.95) continue;
            const q = bins[Math.floor(H / 15) % 24], w = C;
            q.w += w; q.L += L * w; q.C += C * w; q.a += Math.cos((H * Math.PI) / 180) * w; q.b += Math.sin((H * Math.PI) / 180) * w;
          }
          const best = bins.reduce((m, q) => (q.w > m.w ? q : m));
          if (best.w < n * 0.0007) { done({ id: 'cover', name: 'From the cover', L: light / n > 0.6 ? 0.4 : 0.27, C: 0.012, H: 260 }); return; }
          const H = ((Math.atan2(best.b, best.a) * 180) / Math.PI + 360) % 360, L = best.L / best.w, C = best.C / best.w;
          const sunny = L > 0.7 && C > 0.1 && H > 60 && H < 115;
          done({ id: 'cover', name: 'From the cover', L: sunny ? 0.8 : clamp(L, 0.33, 0.47), C: clamp(C, 0.05, 0.16), H });
        } catch (err) { done(null); }
      };
      img.src = src;
    });
  }
  function palette(ink, dark) {
    if (ink.deep) {
      const { L, C, H, deep } = ink, text = oklch(0.3, deep * 0.62, H);
      return {
        cloth: oklch(L, C, H), onCloth: text, onClothSoft: oklch(0.43, deep * 0.8, H), band: oklch(0.36, deep * 0.8, H, 0.34),
        paper: dark ? oklch(0.215, 0.014, H) : oklch(Math.min(0.99, Math.max(0.972, L + 0.03)), C * 0.24, H), ink: dark ? oklch(0.905, 0.012, H) : oklch(0.25, deep * 0.4, H), faint: dark ? oklch(0.905, 0.012, H, 0.3) : oklch(0.25, deep * 0.4, H, 0.3),
        accent: dark ? oklch(0.82, clamp(deep, 0.02, 0.09), H) : oklch(0.45, deep, H), mark: dark ? oklch(0.42, clamp(deep, 0.025, 0.08), H) : oklch(Math.min(L, 0.91), Math.max(C * 1.15, 0.014), H), fold: dark ? 'rgba(0,0,0,0.34)' : oklch(0.3, deep * 0.5, H, 0.17)
      };
    }
    const { L, C, H } = ink, bright = L > 0.66, t = Math.min(C, 0.16) / 0.16;
    return {
      cloth: oklch(L, C, H), onCloth: bright ? oklch(0.22, 0.04, H) : oklch(0.965, 0.018 * t, H), onClothSoft: bright ? oklch(0.22, 0.04, H, 0.72) : oklch(0.965, 0.018 * t, H, 0.76), band: bright ? oklch(0.22, 0.04, H, 0.4) : oklch(0.96, 0.03 * t, H, 0.42),
      paper: dark ? oklch(0.215, 0.018 * t, H) : oklch(0.972, 0.011 * t, H), ink: dark ? oklch(0.905, 0.014 * t, H) : oklch(0.235, 0.035 * t, H), faint: dark ? oklch(0.905, 0.014 * t, H, 0.3) : oklch(0.235, 0.035 * t, H, 0.3),
      accent: dark ? oklch(0.79, clamp(C, 0.02, 0.11), H) : oklch(bright ? 0.5 : clamp(L, 0.36, 0.48), C, H), mark: dark ? oklch(0.42, clamp(C, 0.03, 0.1), H) : oklch(0.885, clamp(C * 0.95, 0.03, 0.12), H), fold: dark ? 'rgba(0,0,0,0.34)' : oklch(0.3, 0.03 * t, H, 0.2)
    };
  }

  /* ---------- Setting type ---------- */
  const isHindi = (s) => (String(s).match(/[\u0900-\u097F]/g) || []).length > (String(s).match(/[A-Za-z]/g) || []).length;
  function wrap(x, text, width) {
    const lines = [];
    String(text).split(/\n+/).forEach((para, p) => {
      let line = '';
      para.trim().split(/[ \t\u00a0]+/).forEach((word) => {
        const next = line ? line + ' ' + word : word;
        if (line && x.measureText(next).width > width) { lines.push({ text: line, para: lines.length && lines[lines.length - 1].p !== p }); lines[lines.length - 1].p = p; line = word; } else line = next;
      });
      if (line) { lines.push({ text: line, para: Boolean(lines.length) && lines[lines.length - 1].p !== p, p }); }
    });
    return lines;
  }
  // The same number of lines, as even as they can be, so no word is left alone at the end
  function evenly(x, text, width) {
    const lines = wrap(x, text, width);
    if (lines.length < 2 || lines.length > 12) return lines;
    let a = width * 0.55, b = width;
    for (let i = 0; i < 9; i++) { const m = (a + b) / 2; if (wrap(x, text, m).length > lines.length) a = m; else b = m; }
    return wrap(x, text, b);
  }
  // The largest size at which the text fits
  function fit(x, text, family, width, height, min, max, lead) {
    const gap = 0.55;
    const at = (size) => {
      x.font = font(size, family);
      const lines = wrap(x, text, width);
      const tall = lines.length * size * lead + lines.filter((l) => l.para).length * size * gap;
      return { size, tall, lines, ok: tall <= height && lines.every((l) => x.measureText(l.text).width <= width + 1) };
    };
    let a = min, b = max, best = at(min);
    if (!best.ok) return Object.assign(best, { lead, gap });
    for (let i = 0; i < 12; i++) { const m = (a + b) / 2, r = at(m); if (r.ok) { best = r; a = m; } else b = m; }
    x.font = font(best.size, family);
    best.lines = evenly(x, text, width);
    return Object.assign(best, { lead, gap });
  }
  function put(x, block, left, top, family, color) {
    x.font = font(block.size, family); x.fillStyle = color; x.textBaseline = 'alphabetic';
    let y = top + block.size * (0.5 + block.lead / 2) * 0.93;
    block.lines.forEach((l) => { if (l.para) y += block.size * block.gap; x.fillText(l.text, left, y); y += block.size * block.lead; });
    return block.tall;
  }
  function oneLine(x, text, family, size, min, width) {
    for (x.font = font(size, family); size > min && x.measureText(text).width > width; x.font = font(size, family)) size -= 1;
    if (x.measureText(text).width > width) { while (text.length > 4 && x.measureText(text + '…').width > width) text = text.slice(0, -1).trimEnd(); text = text.replace(/[\s,'‘“(:-]+$/, '') + '…'; }
    return { text, size };
  }
  /* ---------- Names. A downloaded file often carries the website, the publisher, the year and the writer in its title ---------- */
  const SHOP = 'z-?lib(?:rary)?|1lib|libgen|library genesis|oceanofpdf|pdfdrive|pdfroom|anna.?s archive|epubdrive|ebookelo|dokumen|vdoc|allbookserve|bookszone|archive|scribd|mindlily';
  const SITE = new RegExp('(?:www\\.)?(?:' + SHOP + ')(?:\\.[a-z]{2,4}){0,2}', 'i');
  const lettersIn = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[\p{L}\p{M}]+/gu) || [];
  // Whether the words are the writer's name, in any order: "Dubey, Divya Prakash", "Jeffers"
  function isWriter(part, author) {
    const a = new Set(lettersIn(author)), p = lettersIn(part).filter((w) => !/^(and|by|translation|translator|editor|ed)$/.test(w));
    if (!a.size || !p.length || p.length > 14) return false;
    const hits = p.filter((w) => a.has(w)), all = new Set(hits);
    return hits.some((w) => w.length > 2) && (hits.length === p.length || (all.size === a.size && hits.length >= 2) || (a.size === 1 && hits.length === 1 && p.length <= 6 && /[,_;]/.test(part)));
  }
  // "( … )" at the very end, with any brackets inside it
  function lastBracket(t) {
    if (!/\)$/.test(t)) return null;
    for (let i = t.length - 1, n = 0; i >= 0; i--) { if (t[i] === ')') n++; else if (t[i] === '(' && --n === 0) return { rest: t.slice(0, i).trim(), inside: t.slice(i + 1, -1).trim() }; }
    return null;
  }
  const EDITION = /\s*[-,]?\s*\b(?:(?:revised|updated|expanded|illustrated|annotated|anniversary|international|new|first|second|third|fourth|fifth|\d+(?:st|nd|rd|th))(?:\s+and\s+|\s+|\s*&\s*))+(?:edition|edn?)\b\.?/i;
  function realAuthor(a) {
    let t = String(a || '').trim();
    if (/@|^(unknown|un-?named|unnamed|na|n\/a|anonymous|author|admin|user|calibre)$/i.test(t) || SITE.test(t) || /\b(?:www\.|\.com\b|\.org\b)/i.test(t)) return '';
    t = t.replace(/_/g, ' ').replace(/,?\s*\(?\b1\d{3}\s*[-–]\s*(?:\d{4})?\)?\.?$/, '').replace(/,\s*(?:M\.?D\.?|Ph\.?D\.?)$/i, '').replace(/(?:,| and| &)\s+[^,]*\b(?:press|publications?|publishers?|publishing)$/i, '').trim();
    const turn = /^([^\s,]+),\s*([^,]+)$/.exec(t); // "Guha, Ramachandra"
    if (turn && !/\s(?:and|&)\s/.test(turn[2]) && turn[2].split(/\s+/).length < 4) t = turn[2] + ' ' + turn[1];
    if (/[A-Z]{3}/.test(t) && t === t.toUpperCase()) t = t.toLowerCase().replace(/(^|[\s.-])(\p{L})/gu, (m, x, y) => x + y.toUpperCase());
    return t.replace(/\s+/g, ' ');
  }
  // What a reader would call the book, and who wrote it
  function cleanNames(title, author) {
    const given = String(title || '').trim();
    let t = given, who = realAuthor(author), file = false;
    t = t.replace(/(^|\s)(\p{Lu})_(?=\s)/gu, '$1$2.').replace(/\.(?:epub|pdf|mobi|azw3?)$/i, '').replace(/\s*\(\d\)$/, '');
    const joined = /_/.test(t) && !/\s/.test(t); // a file name, with _ for every space
    if (new RegExp('^_*' + SITE.source + '[_\\s-]+', 'i').test(t)) { t = t.replace(new RegExp('^_*' + SITE.source + '[_\\s-]+', 'i'), ''); file = true; }
    if (joined) { t = t.replace(/__+/g, ': ').replace(/_/g, ' ').trim(); file = true; }
    for (let b; (b = lastBracket(t)) && b.rest && SITE.test(b.inside) && b.inside.length < 40;) { t = b.rest; file = true; }
    const tail = new RegExp('\\s*(?:-+|\\||\\[)\\s*' + SITE.source + '\\]?$', 'i'); if (tail.test(t)) { t = t.replace(tail, '').trim(); file = true; }
    // "(2012_2017, Random House)" and, before it, "-Penguin Books"
    const year = /\s*\((?:1[5-9]|20)\d\d(?:_\d{4})?(?:,[^()]*)?\)$/;
    if (year.test(t) && t.replace(year, '').length > 3) { t = t.replace(year, ''); const p = /\s?-\s?(\p{Lu}[^-_]{2,60})$/u.exec(t); if (/ - /.test(t) && p && t.indexOf(' - ') < p.index) t = t.slice(0, p.index); file = true; }
    // The writer, in brackets or after a dash or an underscore, at either end
    const b = lastBracket(t);
    if (b && b.rest && (isWriter(b.inside, who) || (file && !who && !/edition|hindi|book \d/i.test(b.inside)))) { if (!who) who = realAuthor(b.inside.replace(/\s*\[.*$/, '')); t = b.rest; }
    const end = /^(.{2,}?)(?:\s+--\s+|\s+[-–]\s+|_\s?)([^_]+)$/.exec(t), ends = t.lastIndexOf(' - ') > 0 ? [t.slice(0, t.lastIndexOf(' - ')), t.slice(t.lastIndexOf(' - ') + 3)] : end && [end[1], end[2]];
    const dashes = /^(.{2,}?)\s+--\s+(.+)$/.exec(t), surnameOnly = (p) => !file && lettersIn(p).length < lettersIn(who).length; // "Gandhi - A Life" is a title
    const start = /^(.{2,90}?)\s+-\s+(.{2,})$/.exec(t);
    if (dashes && isWriter(dashes[2], who)) t = dashes[1];
    else if (start && isWriter(start[1], who) && !surnameOnly(start[1])) t = start[2];
    else if (ends && isWriter(ends[1], who) && !surnameOnly(ends[1])) t = ends[0];
    else if (end && isWriter(end[2], who) && !surnameOnly(end[2])) t = end[1];
    else if (ends && joined && !who && ends[1].split(/\s+/).length < 5) { who = realAuthor(ends[1]); t = ends[0]; }
    t = t.replace(/\s*_\s+/g, ': ').replace(/_/g, ' ');
    // What the shop added
    t = t.replace(/\s*\((?:[^()]*(?:edition|hindi|quick reads|guides?|\bbook \d+)[^()]*|vintage|picador|penguin[^()]*|harper[^()]*)\)/gi, '').replace(EDITION, '');
    t = t.replace(/\s+([:,])/g, '$1').replace(/\s+/g, ' ').replace(/^[\s:,-]+|[\s:,_-]+$/g, '');
    return { title: t || given, author: who };
  }
  // Short enough for a spine: without a subtitle that runs on
  function shortTitle(title) {
    let t = String(title || '');
    if (t.length > 34) { const cut = t.split(/\s*[:|।]\s+|\s+:\s*|\s*\|\s*/)[0]; if (cut.length >= 4) t = cut; }
    return t.trim();
  }

  // Without footnote numbers, or a quotation mark whose partner was left behind in the book
  function tidy(text) {
    let t = String(text || '').replace(/\[\d{1,3}\]/g, '').replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
    const n = (c) => t.split(c).length - 1;
    if (n('“') < n('”') && /”$/.test(t)) t = t.slice(0, -1).trim();
    if (n('“') > n('”') && /^“/.test(t)) t = t.slice(1).trim();
    if (n('"') % 2) t = t.replace(/^"|"$/, '').trim();
    return t;
  }

  const SIZES = { portrait: { name: 'Portrait', w: 1080, h: 1350, top: 0, bottom: 0 }, square: { name: 'Square', w: 1080, h: 1080, top: 0, bottom: 0 }, story: { name: 'Story', w: 1080, h: 1920, top: 150, bottom: 190 } };

  /* ---------- The three looks. Each returns false if the words do not fit ---------- */
  function drawSpine(x, W, H, o, c, safe) {
    const S = 196;
    x.fillStyle = c.paper; x.fillRect(0, 0, W, H);
    x.fillStyle = c.cloth; x.fillRect(0, 0, S, H);
    // The joint where the cover bends
    const fold = x.createLinearGradient(S, 0, S + 46, 0); fold.addColorStop(0, c.fold); fold.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = fold; x.fillRect(S, 0, 46, H);
    // Raised bands, as on a bound book
    const first = 66 + safe.top, last = H - 66 - safe.bottom;
    x.fillStyle = c.band; [first, first + 12, last, last - 12].forEach((y) => x.fillRect(0, y - 2, S, 4));

    // Title down from the top band, author up to the bottom one
    const from = first + 52, room = last - 52 - from;
    const author = o.author ? oneLine(x, o.author, 'Card Name', 50, 32, room * 0.4) : null;
    if (author) x.font = font(author.size, 'Card Name');
    const authorLong = author ? x.measureText(author.text).width : 0;
    const titleRoom = room - (author ? authorLong + 50 : 0);
    x.save(); x.translate(S / 2, from); x.rotate(Math.PI / 2); x.textBaseline = 'middle'; x.fillStyle = c.onCloth;
    x.font = font(66, 'Card Name');
    const asc = isHindi(o.title) ? 0.02 : 0.05;
    if (x.measureText(o.title).width > titleRoom && o.title.includes(' ')) {
      const t = fit(x, o.title, 'Card Name', titleRoom, 140, 30, 66, 1.02), two = t.lines.slice(0, 2);
      x.font = font(t.size, 'Card Name');
      if (t.lines.length > 2) two[1] = { text: oneLine(x, t.lines.slice(1).map((l) => l.text).join(' '), 'Card Name', t.size, t.size, titleRoom).text };
      two.forEach((l, i) => x.fillText(l.text, 0, (i - (two.length - 1) / 2) * t.size * 1.02 + t.size * asc));
    } else {
      const t = oneLine(x, o.title, 'Card Name', 100, 44, titleRoom); x.font = font(t.size, 'Card Name'); x.fillText(t.text, 0, t.size * asc);
    }
    if (author) { x.fillStyle = c.onClothSoft; x.font = font(author.size, 'Card Name'); x.fillText(author.text, room - authorLong, author.size * asc); }
    x.restore();

    const L = S + 96, R = W - 84, width = R - L, top = 92 + safe.top, bottom = H - (o.sign ? 138 : 92) - safe.bottom;
    const lead = isHindi(o.text) ? 1.56 : 1.3;
    const note = o.note ? fit(x, o.note, 'Card Note', width, (bottom - top) * 0.3, 27, 42, isHindi(o.note) ? 1.5 : 1.34) : null;
    const q = fit(x, o.text, 'Card Text', width, bottom - top - (note ? note.tall + 54 : 0), 29, o.text.length < 90 ? 104 : 80, lead);
    const all = q.tall + (note ? note.tall + 54 : 0);
    let y = top + Math.max(0, (bottom - top - all) / 2);
    y += put(x, q, L, y, 'Card Text', c.ink);
    if (note) put(x, note, L, y + 54, 'Card Note', c.accent);
    if (o.sign) { x.font = font(33, 'Card Name'); x.fillStyle = c.accent; x.textAlign = 'right'; x.fillText(o.sign, R, H - 72 - safe.bottom); x.textAlign = 'left'; }
    return q.ok && (!note || note.ok);
  }

  function drawPoster(x, W, H, o, c, safe) {
    x.fillStyle = c.cloth; x.fillRect(0, 0, W, H);
    const M = 84, width = W - 2 * M, top = 84 + safe.top, foot = H - 84 - safe.bottom;
    const t = oneLine(x, o.title, 'Card Name', 56, 36, width), a = o.author || o.sign ? oneLine(x, o.author || ' ', 'Card Name', 42, 30, o.sign ? width * 0.62 : width) : null;
    x.textBaseline = 'alphabetic';
    if (a) { x.font = font(a.size, 'Card Name'); x.fillStyle = c.onClothSoft; x.fillText(a.text, M, foot); }
    if (o.sign) { const s = oneLine(x, o.sign, 'Card Name', 34, 24, width * 0.34); x.font = font(s.size, 'Card Name'); x.fillStyle = c.onClothSoft; x.textAlign = 'right'; x.fillText(s.text, W - M, foot); x.textAlign = 'left'; }
    x.font = font(t.size, 'Card Name'); x.fillStyle = c.onCloth; x.fillText(t.text, M, foot - (a ? a.size * 1.16 : 0));
    const bottom = foot - 180, big = o.text.length <= 230, family = big ? 'Card Poster' : 'Card Text', hindi = isHindi(o.text);
    const note = o.note ? fit(x, o.note, 'Card Note', width, (bottom - top) * 0.28, 28, 42, isHindi(o.note) ? 1.5 : 1.34) : null;
    const q = fit(x, o.text, family, width, bottom - top - (note ? note.tall + 50 : 0), 30, 190, hindi ? (big ? 1.34 : 1.54) : big ? 1.08 : 1.28);
    put(x, q, M, top, family, c.onCloth);
    if (note) put(x, note, M, top + q.tall + 50, 'Card Note', c.onClothSoft);
    return q.ok && (!note || note.ok);
  }

  function drawPage(x, W, H, o, c, safe) {
    x.fillStyle = c.paper; x.fillRect(0, 0, W, H);
    const M = 92, width = W - 2 * M, head = 108 + safe.top, top = head + 62, hindi = isHindi(o.text), lead = hindi ? 1.66 : 1.45;
    const note = o.note ? fit(x, o.note, 'Card Note', width - 40, (H - top) * 0.22, 27, 40, isHindi(o.note) ? 1.5 : 1.34) : null;
    const floor = H - safe.bottom - (note ? note.tall + 118 : 0);
    // A running set of words, each knowing whether it is yours
    const words = [];
    const add = (text, mine) => String(text || '').split(/\n+/).forEach((para, i) => para.trim().split(/\s+/).filter(Boolean).forEach((w, k) => words.push({ w, mine, para: i > 0 && k === 0 })));
    const before = String(o.before || ''), after = String(o.after || '');
    add(before, false); add(o.text, true); add(after, false);
    if (/\n\s*$/.test(before)) { const f = words.find((w) => w.mine); if (f) f.para = true; }
    if (/^\s*\n/.test(after)) { const at = words.findIndex((w) => w.mine), n = words.findIndex((w, i) => i > at && !w.mine); if (n > 0) words[n].para = true; }
    const set = (size) => {
      x.font = font(size, 'Card Text');
      const space = x.measureText(' ').width, lines = []; let line = null;
      words.forEach((w) => {
        const wide = x.measureText(w.w).width, indent = w.para ? size * 1.2 : 0;
        if (!line || w.para || line.x + (line.list.length ? space : 0) + wide > width) { if (line) line.last = w.para; line = { list: [], x: indent, indent, last: false }; lines.push(line); } else line.x += space;
        line.list.push({ w, wide }); line.x += wide;
      });
      if (line) line.last = true;
      return { size, space, lines, a: lines.findIndex((l) => l.list.some((i) => i.w.mine)), b: lines.length - 1 - [...lines].reverse().findIndex((l) => l.list.some((i) => i.w.mine)) };
    };
    const room = floor - top, share = before || after ? 0.66 : 0.94;
    let lo = 29, hi = !before && !after ? 84 : o.text.length < 120 ? 66 : 54, r = set(lo);
    const ok = (r.b - r.a + 1) * lo * lead <= room * (before || after ? 0.96 : 1);
    for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2, t = set(m); if ((t.b - t.a + 1) * m * lead <= room * share) { r = t; lo = m; } else hi = m; }
    // A short article cannot fill the page with its surroundings, so its type grows instead
    if ((before || after) && r.lines.length * r.size * lead < room * 0.8) for (let i = 0, a = r.size, z = 104; i < 9; i++) { const m = (a + z) / 2, t = set(m); if (t.lines.length * m * lead <= room * 0.9) { r = t; a = m; } else z = m; }
    const step = r.size * lead, tall = (r.b - r.a + 1) * step;
    let y0 = top + (room - tall) * 0.46 - r.a * step; // the first line of everything
    if (y0 > top) y0 = before ? top : Math.max(top, y0);
    else if (before) y0 = top - Math.round((top - y0) / step) * step; // whole lines under the running head
    x.save(); x.beginPath(); x.rect(0, top - 6, W, floor - top + 6); x.clip(); x.textBaseline = 'alphabetic';
    r.lines.forEach((l, i) => {
      const y = y0 + i * step; if (y + step < top - 6 || y > floor) return;
      // Ragged on the right: at this width, straight edges would leave holes in the lines
      let at = M + l.indent; const spots = l.list.map((k) => { const p = at; at += k.wide + r.space; return p; });
      const mine = l.list.map((k, n) => (k.w.mine ? n : -1)).filter((n) => n >= 0);
      if (mine.length) {
        // One sweep of the pen for each line, never quite straight
        const a = spots[mine[0]] - 9, b = spots[mine[mine.length - 1]] + l.list[mine[mine.length - 1]].wide + 9, n = (k) => (((i - r.a) * 37 + k * 53) % 9) - 4;
        const up = y + step * 0.5 - r.size * (hindi ? 0.72 : 0.56), low = y + step * 0.5 + r.size * (hindi ? 0.56 : 0.5);
        x.fillStyle = c.mark; x.beginPath(); x.moveTo(a + n(1), up + n(2) * 0.6); x.lineTo(b + n(3), up + n(4) * 0.6); x.lineTo(b + n(5), low + n(6) * 0.6); x.lineTo(a + n(7), low + n(8) * 0.6); x.closePath(); x.fill();
      }
      x.font = font(r.size, 'Card Text');
      l.list.forEach((k, n) => { x.fillStyle = k.w.mine ? c.ink : c.faint; x.fillText(k.w.w, spots[n], y + step * 0.5 + r.size * 0.29); });
    });
    x.restore();
    // The running head
    const a = o.author ? oneLine(x, o.author, 'Card Name', 40, 26, width * 0.44) : null;
    if (a) x.font = font(a.size, 'Card Name');
    const wideA = a ? x.measureText(a.text).width : 0, t = oneLine(x, o.title, 'Card Name', 40, 28, width - (a ? wideA + 50 : 0));
    x.textBaseline = 'alphabetic'; x.fillStyle = c.accent; x.font = font(t.size, 'Card Name'); x.fillText(t.text, M, head);
    if (a) { x.font = font(a.size, 'Card Name'); x.fillText(a.text, W - M - wideA, head); }
    x.fillRect(M, head + 20, width, 2);
    if (note) { x.fillStyle = c.accent; x.fillRect(M, floor + 34, 5, note.tall - 6); put(x, note, M + 34, floor + 28, 'Card Note', c.accent); }
    if (o.sign) {
      const s = oneLine(x, o.sign, 'Card Name', 33, 24, width * 0.5); x.font = font(s.size, 'Card Name');
      const w = x.measureText(s.text).width, y = H - 56 - safe.bottom;
      x.fillStyle = c.paper; x.fillRect(W - M - w - 26, y - 44, w + 26 + M, 66); x.fillStyle = c.accent; x.fillText(s.text, W - M - w, y);
    }
    return ok && (!note || note.ok);
  }

  const LOOKS = { spine: ['Spine', drawSpine], page: ['Marked page', drawPage], poster: ['Poster', drawPoster] };
  function draw(canvas, o, scale = 1) {
    const size = SIZES[o.size] || SIZES.portrait, x = canvas.getContext('2d');
    canvas.width = Math.round(size.w * scale); canvas.height = Math.round(size.h * scale);
    x.setTransform(scale, 0, 0, scale, 0, 0); x.textAlign = 'left';
    return LOOKS[o.look][1](x, size.w, size.h, o, palette(o.ink, o.dark), size);
  }

  /* ---------- The card maker ---------- */
  const KEY = 'steep_card_v1';
  const saved = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (err) { return {}; } };
  const keep = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (err) { /* only a convenience */ } };
  const STYLE = `
    .cm { position: fixed; inset: 0; z-index: 70; display: grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) 372px; background: var(--bg-page); color: var(--text-primary); font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "Steep Devanagari Sans", sans-serif; }
    .cm-head { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; padding: calc(10px + env(safe-area-inset-top)) 16px 10px; border-bottom: 1px solid var(--border-color); }
    .cm-head h2 { font-size: 15px; font-weight: 600; margin: 0; }
    .cm-stage { min-width: 0; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 28px; background: var(--bg-subtle); }
    .cm-stage canvas { max-width: 100%; max-height: 100%; width: auto; height: auto; box-shadow: 0 18px 50px -12px rgba(0, 0, 0, 0.35); }
    .cm-side { display: flex; flex-direction: column; min-height: 0; border-left: 1px solid var(--border-color); background: var(--bg-surface); }
    .cm-options { flex: 1; min-height: 0; overflow-y: auto; padding: 18px 18px 8px; }
    .cm fieldset { border: 0; margin: 0 0 20px; padding: 0; min-width: 0; }
    .cm legend, .cm label.cm-l { display: block; font-size: 13px; font-weight: 600; color: var(--text-secondary); margin-bottom: 8px; padding: 0; }
    .cm button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
    .cm button:focus-visible, .cm input:focus-visible, .cm textarea:focus-visible, .cm summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .cm-looks { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .cm-looks button { padding: 0; font-size: 12.5px; color: var(--text-secondary); text-align: center; }
    .cm-looks canvas { display: block; width: 100%; height: auto; margin-bottom: 6px; outline: 1px solid var(--border-color); }
    .cm-looks [aria-pressed="true"] { color: var(--text-primary); font-weight: 600; }
    .cm-looks [aria-pressed="true"] canvas { outline: 3px solid var(--accent); }
    .cm-inks { display: flex; flex-wrap: wrap; gap: 9px; }
    .cm .cm-inks button { width: 34px; height: 34px; border-radius: 3px; }
    .cm .cm-inks button { box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.13); }
    .cm .cm-inks [aria-pressed="true"] { box-shadow: 0 0 0 2px var(--bg-surface), 0 0 0 4px var(--accent); }
    .cm-seg { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; border: 1px solid var(--border-color); border-radius: 8px; overflow: hidden; }
    .cm .cm-seg button { min-height: 38px; font-size: 13px; }
    .cm .cm-seg button + button { border-left: 1px solid var(--border-color); }
    .cm .cm-seg [aria-pressed="true"] { background: var(--accent-soft); font-weight: 600; }
    .cm-check { display: flex; align-items: center; gap: 9px; min-height: 36px; font-size: 14px; cursor: pointer; }
    .cm-check input { width: 18px; height: 18px; accent-color: var(--accent); }
    .cm details { margin-bottom: 18px; }
    .cm summary { font-size: 13px; font-weight: 600; color: var(--text-secondary); cursor: pointer; padding: 6px 0; }
    .cm textarea, .cm input[type="text"] { box-sizing: border-box; width: 100%; border: 1px solid var(--border-color); border-radius: 8px; background: var(--bg-page); color: var(--text-primary); font: 16px/1.5 Georgia, "Steep Devanagari Serif", serif; padding: 9px 11px; margin-bottom: 12px; }
    .cm input[type="text"] { font: 16px Inter, "Steep Devanagari Sans", sans-serif; }
    .cm input#cmBook { margin-bottom: 8px; }
    .cm input#cmAuthor { margin-bottom: 6px; }
    .cm-hint { font-size: 12.5px; line-height: 1.45; color: var(--text-muted); margin: 0; }
    .cm .cm-hint button { color: var(--accent); font-weight: 600; text-decoration: underline; text-underline-offset: 2px; padding: 2px 0; }
    .cm-warn { font-size: 13px; line-height: 1.45; margin: 0 0 12px; color: var(--accent); }
    .cm-do { display: flex; gap: 8px; padding: 12px 18px calc(14px + env(safe-area-inset-bottom)); border-top: 1px solid var(--border-color); }
    .cm .cm-do button { flex: 1; min-height: 44px; border-radius: 9px; border: 1px solid var(--border-color); font-size: 14px; font-weight: 600; white-space: nowrap; padding: 0 10px; }
    .cm .cm-do .cm-main { background: var(--accent); border-color: var(--accent); color: var(--bg-surface); flex: 1.5; }
    .cm .cm-x { min-width: 44px; min-height: 36px; font-size: 14px; font-weight: 500; color: var(--text-secondary); }
    .cm [hidden] { display: none !important; }
    @media (max-width: 760px) {
      .cm { grid-template: auto minmax(0, 46fr) minmax(0, 54fr) / minmax(0, 1fr); }
      .cm-stage { padding: 14px; }
      .cm-side { border-left: 0; border-top: 1px solid var(--border-color); }
      .cm-options { padding-top: 14px; }
      .cm-looks { grid-template-columns: repeat(3, 84px); }
    }`;

  /* o: { text, note, title, author, cover, context: async () => ({ before, after }), onShared(how), toast(text) } */
  function open(o) {
    if (!document.getElementById('cmStyle')) { const s = document.createElement('style'); s.id = 'cmStyle'; s.textContent = STYLE; document.head.appendChild(s); }
    const was = document.activeElement, s = Object.assign({ look: 'spine', size: 'portrait', dark: false, sign: '', note: false }, saved());
    if (!LOOKS[s.look]) s.look = 'spine';
    if (!SIZES[s.size]) s.size = 'portrait';
    const original = tidy(o.text);
    // As Steep would have them. An article's title comes from its page and needs no cleaning
    const given = o.book ? cleanNames(o.title, o.author) : { title: o.title, author: String(o.author || '').trim() };
    const plain = { t: shortTitle(given.title), a: given.author };
    const card = { text: original, title: o.names ? o.names.t : plain.t, author: o.names ? o.names.a : plain.a, before: '', after: '' };
    let known = { t: card.title, a: card.author };
    // A book keeps its own colour, deep or soft, whichever kind you chose last
    const own = inkForTitle(o.title), usual = (i) => (s.soft ? soften(i) : i);
    let ink = usual(own), picked = false, fromCover = null, file = null, turn = 0, closed = false;

    const box = document.createElement('div');
    box.className = 'cm'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'cmTitle');
    box.innerHTML = `
      <div class="cm-head"><h2 id="cmTitle">Make a card</h2><button type="button" class="cm-x" data-x>Close</button></div>
      <div class="cm-stage"><canvas role="img"></canvas></div>
      <div class="cm-side"><div class="cm-options">
        <p class="cm-warn" role="status" hidden></p>
        <fieldset><legend>Style</legend><div class="cm-looks">${Object.keys(LOOKS).map((k) => `<button type="button" data-look="${k}"><canvas aria-hidden="true"></canvas>${LOOKS[k][0]}</button>`).join('')}</div></fieldset>
        <fieldset><legend>Book and writer</legend>
          <input type="text" id="cmBook" autocomplete="off" aria-label="Book" placeholder="Book">
          <input type="text" id="cmAuthor" autocomplete="off" aria-label="Writer" placeholder="Writer">
          <p class="cm-hint"><span data-names></span> <button type="button" data-plain hidden>Undo my changes</button></p></fieldset>
        <fieldset><legend>Soft colours</legend><div class="cm-inks" data-soft></div></fieldset>
        <fieldset><legend>Deep colours</legend><div class="cm-inks" data-deep></div><label class="cm-check" style="margin-top:8px"><input type="checkbox" data-dark> Dark paper</label></fieldset>
        <fieldset><legend>Size</legend><div class="cm-seg">${Object.keys(SIZES).map((k) => `<button type="button" data-size="${k}">${SIZES[k].name}</button>`).join('')}</div></fieldset>
        <label class="cm-check" ${o.note ? '' : 'hidden'} style="margin-bottom:14px"><input type="checkbox" data-note> Show my note</label>
        <details><summary>Edit the passage, add your name</summary>
          <label class="cm-l" for="cmText">Passage</label><textarea id="cmText" rows="5"></textarea>
          <label class="cm-l" for="cmSign">Your name or handle</label><input type="text" id="cmSign" autocomplete="off" maxlength="40" placeholder="Leave empty for none">
        </details>
      </div><div class="cm-do"><button type="button" class="cm-main" data-do="share">Share</button><button type="button" data-do="save">Save image</button><button type="button" data-do="copy">Copy</button></div></div>`;
    const $ = (q) => box.querySelector(q), big = $('.cm-stage canvas'), warn = $('.cm-warn');
    $('#cmText').value = card.text; $('#cmBook').value = card.title; $('#cmAuthor').value = card.author; $('#cmSign').value = s.sign || '';
    $('[data-dark]').checked = s.dark; $('[data-note]').checked = Boolean(o.note && s.note);

    const probe = new File(['x'], 'x.png', { type: 'image/png' });
    const canShare = Boolean(navigator.canShare && navigator.canShare({ files: [probe] })), canCopy = Boolean(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write);
    $('[data-do="share"]').hidden = !canShare; $('[data-do="copy"]').hidden = !canCopy;
    if (!canShare) $('[data-do="save"]').classList.add('cm-main');

    const spec = (look, size) => ({ look, size, ink, dark: s.dark, text: card.text || ' ', title: card.title, author: card.author, sign: (s.sign || '').trim(), note: o.note && s.note ? o.note.trim() : '', before: card.text === original ? card.before : '', after: card.text === original ? card.after : '' });
    const choices = () => { const mine = fromCover || own; return { soft: [soften(mine)].concat(SOFTS), deep: (fromCover ? [fromCover] : []).concat(INKS) }; };
    function inks() {
      const all = choices();
      ['soft', 'deep'].forEach((k) => { $('[data-' + k + ']').innerHTML = all[k].map((i) => `<button type="button" data-ink="${i.id}" aria-label="${i.name}" title="${i.name}" aria-pressed="${i.id === ink.id}" style="background:${oklch(i.L, i.C, i.H)}"></button>`).join(''); });
    }
    function names() {
      const mine = card.title !== plain.t || card.author !== plain.a;
      $('[data-plain]').hidden = !mine;
      $('[data-names]').textContent = mine ? 'Steep will use this on every card from here.' : 'Change them if anything extra has slipped in.';
    }
    function keepNames() {
      if (card.title === known.t && card.author === known.a) return;
      known = { t: card.title, a: card.author };
      if (o.onNames) o.onNames(card.title === plain.t && card.author === plain.a ? null : known);
    }
    async function render() {
      const mine = ++turn;
      file = null;
      await loadType(card.text + (o.note || '') + card.title + card.author + (s.sign || '') + card.before + card.after);
      if (mine !== turn || closed) return;
      const fits = draw(big, spec(s.look, s.size));
      big.setAttribute('aria-label', card.text + ' ' + card.title + ', ' + card.author);
      box.querySelectorAll('[data-look]').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.look === s.look)); draw(b.querySelector('canvas'), spec(b.dataset.look, 'portrait'), 0.24); });
      $('[data-dark]').parentNode.hidden = s.look === 'poster';
      box.querySelectorAll('[data-size]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.size === s.size)));
      warn.hidden = fits;
      warn.textContent = fits ? '' : 'This passage is too long for the card, so part of it is cut off. ' + (s.size === 'story' ? 'Shorten it under “Edit the passage”.' : 'Choose Story, or shorten it under “Edit the passage”.');
      // Ready before the button is pressed: a phone allows sharing only straight after a tap
      big.toBlob((blob) => {
        if (mine !== turn || !blob) return;
        const name = (card.title || 'Highlight').replace(/[^\p{L}\p{M}\p{N} -]+/gu, '').trim().slice(0, 50) || 'Highlight';
        file = new File([blob], name + '.png', { type: 'image/png' });
      }, 'image/png');
    }
    const change = (part) => { Object.assign(s, part); keep({ look: s.look, size: s.size, dark: s.dark, sign: s.sign, note: s.note, soft: s.soft }); render(); };
    function close() { if (closed) return; closed = true; keepNames(); document.removeEventListener('keydown', keys, true); document.documentElement.style.overflow = ''; box.remove(); if (was && was.focus) was.focus({ preventScroll: true }); }
    function keys(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'Tab') {
        const all = [...box.querySelectorAll('button, input, textarea, summary')].filter((n) => n.offsetParent), first = all[0], last = all[all.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
      e.stopPropagation(); // the book underneath turns its pages with the arrow keys
    }
    const done = (how, words) => { o.onShared && o.onShared(how); if (words) o.toast && o.toast(words); };
    async function act(how) {
      keepNames();
      if (!file) { o.toast && o.toast('The card is still being drawn. Try again in a moment.'); return; }
      if (how === 'share') {
        try { await navigator.share({ files: [file] }); done('share', 'Card shared'); } catch (err) { if (err.name !== 'AbortError') o.toast && o.toast('Sharing did not work here. Use Save image instead.'); }
      } else if (how === 'copy') {
        try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]); done('copy', 'Card copied. Paste it into your post.'); } catch (err) { o.toast && o.toast('The card could not be copied. Use Save image instead.'); }
      } else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); done('save', 'Card saved');
      }
    }
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if ('x' in b.dataset) close();
      else if (b.dataset.look) change({ look: b.dataset.look });
      else if (b.dataset.size) change({ size: b.dataset.size });
      else if (b.dataset.ink) { const all = choices(), soft = Boolean(b.closest('[data-soft]')); ink = all[soft ? 'soft' : 'deep'].find((i) => i.id === b.dataset.ink); picked = true; inks(); $('[data-ink="' + ink.id + '"]').focus({ preventScroll: true }); change({ soft }); }
      else if ('plain' in b.dataset) { $('#cmBook').value = card.title = plain.t; $('#cmAuthor').value = card.author = plain.a; names(); change({}); $('#cmBook').focus(); }
      else if (b.dataset.do) act(b.dataset.do);
    });
    box.addEventListener('change', (e) => { if ('dark' in e.target.dataset) change({ dark: e.target.checked }); if ('note' in e.target.dataset) change({ note: e.target.checked }); });
    let typing = null;
    box.addEventListener('input', (e) => {
      const id = e.target.id; if (!/^cm(Text|Book|Author|Sign)$/.test(id)) return;
      if (id === 'cmText') card.text = e.target.value.trim(); else if (id === 'cmBook') card.title = e.target.value.trim(); else if (id === 'cmAuthor') card.author = e.target.value.trim(); else s.sign = e.target.value;
      names(); file = null; clearTimeout(typing); typing = setTimeout(() => change({}), 250);
    });
    document.addEventListener('keydown', keys, true);
    document.documentElement.style.overflow = 'hidden';
    document.body.appendChild(box); names(); inks(); render(); $('[data-x]').focus({ preventScroll: true });
    inkFromCover(o.cover).then((c) => { if (c && !closed) { fromCover = c; if (!picked) ink = usual(c); inks(); render(); } });
    if (o.context) Promise.resolve(o.context()).then((c) => { if (c && !closed) { card.before = c.before || ''; card.after = c.after || ''; render(); } }).catch(() => {});
    return close;
  }

  // A small square in a title's own colour, for lists
  const tile = (title) => { const i = inkForTitle(title), p = palette(i, false); return { ground: p.cloth, type: p.onCloth }; };

  window.SteepCards = { tile, open, draw, cleanNames, soften, SOFTS, tidy, loadType, INKS, inkForTitle, inkFromCover, shortTitle, realAuthor };
})();
