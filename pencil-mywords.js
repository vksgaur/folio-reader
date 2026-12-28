// My words: every word looked up while reading, kept with its book (so EPUB words sync with Steep) or with its PDF.
// Each word: { id, w, b: base form, m: meaning, s: sentence, c + start or page: where, place, t, u, n: times looked up, lv, due }
const Books = window.SteepBooks, DAY = 864e5, GAPS = [1, 3, 7, 16, 35, 90];
const $ = (s) => document.querySelector(s);

const ends = (w) => /[.!?।]["”’')\]]*$/.test(w.t) && !/^["“‘(]*(Mr|Mrs|Ms|Dr|St|Prof|No|vs|[A-Z])\.$/.test(w.t);
// What stands around words a to b in their paragraph: the rest of their sentences and one more on each side
export function around(words, a, b, most = 30) {
  let i = a, j = b, full = 0;
  while (i > 0 && a - i < most && !words[i].first && !(ends(words[i - 1]) && full++)) i--;
  full = 0;
  while (j < words.length - 1 && j - b < most && !words[j + 1].first && !(ends(words[j]) && full++)) j++;
  const text = (x, y) => words.slice(x, y).map((w) => w.t).join(' ');
  return { before: (i > 0 && i < a && !words[i].first && !ends(words[i - 1]) ? '…' : '') + text(i, a), after: text(b + 1, j + 1) + (j > b && j < words.length - 1 && !words[j + 1].first && !ends(words[j]) ? '…' : '') };
}

// The sentence around word i, stopping at full stops and at the start of a paragraph
export function sentence(words, i) {
  let a = i, b = i;
  while (a > 0 && i - a < 40 && !words[a].first && !ends(words[a - 1])) a--;
  while (b < words.length - 1 && b - i < 40 && !ends(words[b]) && !words[b + 1].first) b++;
  const cut = (n) => n > 0 && !words[n].first && !ends(words[n - 1]);
  return (cut(a) ? '…' : '') + words.slice(a, b + 1).map((w) => w.t).join(' ') + (b < words.length - 1 && !ends(words[b]) && !words[b + 1].first ? '…' : '');
}

export function setup({ B, all, put, el, toast, hand, openAt, later }) {
  let list = [], queue = [], round = 0;
  const show = (on) => { $('#shelf').hidden = on; $('#words').hidden = !on; scrollTo(0, 0); };
  async function gather() {
    const [books, docs] = await Promise.all([B.shelf().catch(() => []), all('docs')]);
    list = [...books.map((h) => [h, h.title]), ...docs.map((h) => [h, h.name])].flatMap(([h, title]) => Books.wordsOf(h).map((x) => ({ ...x, home: h.id, title })));
    list.sort((a, b) => b.t - a.t);
    return list.length;
  }
  const due = () => list.filter((x) => (x.due || 0) <= Date.now());
  // Changes are made on a fresh copy, so nothing synced meanwhile is lost
  async function change(x, more) {
    const now = Date.now(), book = /^bk-/.test(x.home), h = book ? await B.getBook(x.home) : (await all('docs')).find((d) => d.id === x.home); if (!h?.words?.[x.id]) return;
    h.words = { ...h.words, [x.id]: more ? { ...h.words[x.id], ...more, u: now } : { id: x.id, off: 1, u: now } };
    if (book) { await B.saveBook(h); later(); } else await put('docs', h);
  }
  function marked(x) {
    const p = el('p', { className: 'line' }), at = x.s.toLowerCase().indexOf(x.w.toLowerCase());
    if (at < 0) p.textContent = x.s; else p.append(x.s.slice(0, at), el('mark', { textContent: x.s.slice(at, at + x.w.length) }), x.s.slice(at + x.w.length));
    return p;
  }
  const head = (x) => (x.b && x.b.toLowerCase() !== x.w.toLowerCase() ? `${x.w} → ${x.b}` : x.w);
  function draw() {
    const n = due().length;
    $('#wordsCount').textContent = list.length ? `${list.length} word${list.length > 1 ? 's' : ''} from your reading` : '';
    $('#revise').hidden = $('#wordsOut').hidden = !list.length; $('#revise').textContent = n ? `Revise ${n}` : 'Revise anyway'; $('#card').hidden = true; $('#wordList').hidden = false; $('#wordsTop').hidden = false;
    $('#wordList').replaceChildren(...list.map((x) => el('li', {},
      el('button', { className: 'open', onclick: () => openAt(x) }, el('span', { className: 'name', textContent: head(x) }), el('span', { className: 'mean', textContent: x.m }), ...(x.s ? [marked(x)] : []), el('span', { className: 'meta', textContent: [x.title, x.place].filter(Boolean).join(' · ') })),
      el('button', { className: 'icon', ariaLabel: `Remove ${x.w}`, innerHTML: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>', onclick: async () => { await change(x); list = list.filter((y) => y !== x); draw(); } }))));
    if (!list.length) $('#wordList').append(el('li', {}, el('p', { className: 'small', textContent: 'Nothing here yet. Tap a word with the highlighter, or hold a finger on it, and it is kept here with its meaning and its sentence.' })));
  }
  function next() {
    const x = queue[0], card = $('#card'); $('#wordList').hidden = $('#wordsTop').hidden = true; card.hidden = false;
    if (!x) {
      const soon = Math.min(...list.map((y) => y.due || 0)), days = Math.max(1, Math.round((soon - Date.now()) / DAY));
      card.replaceChildren(el('h2', { textContent: 'Done for now' }), el('p', { className: 'small', textContent: due().length ? '' : `The next word comes back ${days === 1 ? 'tomorrow' : `in ${days} days`}.` }), el('button', { className: 'primary', textContent: 'Back to the list', onclick: draw }));
      return;
    }
    const answer = async (knew) => {
      queue.shift(); if (!knew) queue.push(x);
      // Known words return after longer and longer gaps. A word missed once in this round starts again from tomorrow.
      if (knew) { const lv = x.missed ? 0 : Math.min((x.lv || 0) + 1, GAPS.length), up = { lv, due: Date.now() + GAPS[Math.max(0, lv - 1)] * DAY }; Object.assign(x, up); await change(x, up); } else x.missed = true;
      next();
    };
    const back = el('div', { className: 'answer', hidden: true }, el('p', { className: 'mean', textContent: x.m }), el('p', { className: 'meta', textContent: [x.title, x.place].filter(Boolean).join(' · ') }),
      el('div', { className: 'row' }, el('button', { className: 'plain', textContent: 'Not yet', onclick: () => answer(false) }), el('button', { className: 'primary', textContent: 'I knew it', onclick: () => answer(true) })));
    const flip = el('button', { className: 'primary', textContent: 'Show the meaning', onclick: () => { back.hidden = false; flip.hidden = true; } });
    card.replaceChildren(el('p', { className: 'small', textContent: `${queue.length} of ${round} left` }), el('h2', { textContent: head(x) }), ...(x.s ? [marked(x)] : []), flip, back, el('button', { className: 'stop', textContent: 'Stop here', onclick: draw }));
  }
  $('#revise').onclick = () => { queue = (due().length ? due() : list).slice().sort((a, b) => (a.due || 0) - (b.due || 0)).slice(0, 20).map((x) => { delete x.missed; return x; }); round = queue.length; next(); };
  $('#wordsBack').onclick = () => { show(false); count(); };
  $('#wordsOut').onclick = () => hand(new File([['# My words', '', ...list.flatMap((x) => [`**${head(x)}**: ${x.m.replace(/\n/g, ' ')}`, ...(x.s ? [`> ${x.s}`] : []), `*${[x.title, x.place].filter(Boolean).join(', ')}*`, ''])].join('\n')], 'My words.md', { type: 'text/markdown' }));
  async function count() { const n = await gather(); $('#myWords').textContent = n ? `My words (${n})` : 'My words'; }
  async function open() { await gather(); draw(); show(true); }
  $('#myWords').onclick = open;
  return { count, open, hide: () => { $('#words').hidden = true; } };
}
