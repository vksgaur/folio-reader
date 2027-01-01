/* Sites: websites worth coming back to, as distinct from articles, which are read once.
   Kept on this device and in sites.json in the sync repository. index.html creates it with SteepSites(tools).
   Every site has an id made from its address, so the same site saved on two devices is one entry. */
(function () {
  'use strict';

  const KEY = 'steep_sites_v1', PATH = 'sites.json';
  const SHORT = /^(t\.co|bit\.ly|tinyurl\.com|goo\.gl|ow\.ly|buff\.ly|lnkd\.in|is\.gd|shorturl\.at|rb\.gy|dlvr\.it)$/i;
  const STYLE = `
    .st-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 18px; }
    .st-bar > button, .st-bar > a { min-height: 36px; }
    .st-list { list-style: none; margin: 0; padding: 0; }
    .st-row { display: grid; grid-template-columns: 46px minmax(0, 1fr) auto; gap: 14px; padding: 15px 0; border-bottom: 1px solid var(--border-color); align-items: start; }
    .st-tile { width: 46px; height: 46px; border-radius: 4px; display: flex; align-items: center; justify-content: center; font: 600 21px/1 Georgia, "Steep Devanagari Serif", serif; text-decoration: none; }
    .st-title { display: block; font-size: 16px; font-weight: 600; line-height: 1.35; color: var(--text-primary); text-decoration: none; overflow-wrap: anywhere; }
    .st-title:hover { text-decoration: underline; text-underline-offset: 3px; }
    .st-where { font-size: 12.5px; color: var(--text-muted); margin-top: 2px; overflow-wrap: anywhere; }
    .st-about { font-size: 14px; line-height: 1.5; color: var(--text-secondary); margin-top: 5px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .st-note { font: italic 15px/1.5 Georgia, "Steep Devanagari Serif", serif; color: var(--text-primary); margin-top: 6px; padding-left: 10px; border-left: 2px solid var(--accent); white-space: pre-line; overflow-wrap: anywhere; }
    .st-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .st-do { display: flex; }
    .st-do button { width: 38px; height: 38px; }
    .st-do [aria-pressed="true"] { color: var(--accent); }
    .st-empty { text-align: center; padding: 44px 16px; }
    .st-help { border: 1px solid var(--border-color); border-radius: 10px; padding: 14px 16px; margin-bottom: 18px; font-size: 14px; line-height: 1.55; color: var(--text-secondary); background: var(--bg-surface); }
    .st-help a { display: inline-flex; align-items: center; min-height: 34px; padding: 0 13px; border-radius: 8px; margin: 8px 0; font-weight: 600; text-decoration: none; cursor: grab; }
    .st-back { position: fixed; inset: 0; z-index: 60; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(0, 0, 0, 0.48); }
    .st-form { width: 100%; max-width: 500px; max-height: 92vh; overflow-y: auto; border: 1px solid var(--border-color); border-radius: 16px; padding: 20px; background: var(--bg-surface); color: var(--text-primary); }
    .st-form h2 { font-size: 16px; font-weight: 600; margin: 0 0 14px; }
    .st-form label { display: block; font-size: 13px; font-weight: 500; color: var(--text-secondary); margin: 0 0 5px; }
    .st-form input, .st-form textarea { display: block; width: 100%; box-sizing: border-box; border-radius: 8px; padding: 9px 11px; font-size: 16px; line-height: 1.45; margin-bottom: 13px; }
    .st-form .st-say { font-size: 13px; line-height: 1.45; color: var(--text-secondary); margin: -6px 0 13px; }
    .st-end { display: flex; gap: 8px; justify-content: flex-end; align-items: center; }
    .st-end button { min-height: 40px; padding: 0 16px; border-radius: 9px; font-size: 14px; font-weight: 500; }
    .st-end [data-st-remove] { margin-right: auto; padding-left: 0; }`;
  const PIN = '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="FILL" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5M8 3h8l-1 7 3 4H6l3-4z"/></svg>';
  const PENCIL = '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';

  // Runs on the page being saved, so it must not use anything from this file
  function collector(steep) {
    const meta = (n) => { const m = document.querySelector('meta[name="' + n + '"],meta[property="' + n + '"]'); return m ? m.content : ''; };
    const q = new URLSearchParams({ site: location.href, title: meta('og:title') || document.title || '', about: (meta('description') || meta('og:description')).slice(0, 400), small: '1' });
    const address = steep.replace(/[?#].*$/, '') + '?' + q;
    if (!window.open(address, 'steepSite', 'width=520,height=640')) location.href = address;
  }

  function pageDetails(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const meta = (n) => { const m = doc.querySelector('meta[name="' + n + '"],meta[property="' + n + '"]'); return m ? (m.getAttribute('content') || '').trim() : ''; };
    return { title: meta('og:title') || (doc.querySelector('title') ? doc.querySelector('title').textContent.trim() : '') || meta('og:site_name'), about: meta('description') || meta('og:description') };
  }

  window.SteepSites = function (t) {
    /* t: root, esc, toast, urlKey, domain, tagList, hash, fetchSlow, config(), readJson, headers, toBase64, ink(title), busy(), steepUrl, changed(), query() */
    let all = [], tag = '', helping = false, dirty = false, syncing = null, again = false, timer = null;
    try { const s = JSON.parse(localStorage.getItem(KEY)) || {}; all = Array.isArray(s.items) ? s.items : []; dirty = Boolean(s.dirty); } catch (err) { /* nothing saved yet */ }
    const style = document.createElement('style'); style.textContent = STYLE; document.head.appendChild(style);

    const live = () => all.filter((s) => !s.deleted);
    const tidy = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
    const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ items: all, dirty })); } catch (err) { t.toast('This device is out of space, so the site could not be kept here.'); } };
    function address(raw) {
      let u = String(raw || '').trim();
      if (u && !/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
      try { const x = new URL(u); return /^https?:$/.test(x.protocol) && x.hostname.includes('.') ? x.href : ''; } catch (err) { return ''; }
    }
    function addresses(text) {
      const found = String(text || '').match(/https?:\/\/[^\s<>"'\]]+/gi) || [];
      const list = found.length ? found.map((u) => u.replace(/[).,;:!?…]+$/, '')) : String(text || '').split(/\s+/).filter((w) => /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(w));
      const seen = new Set();
      return list.map(address).filter((u) => u && !seen.has(t.urlKey(u)) && seen.add(t.urlKey(u)));
    }
    const idOf = (url) => 'site-' + t.hash(t.urlKey(url));
    const nameOf = (url) => { const d = t.domain(url), path = new URL(url).pathname.replace(/\/+$/, ''); return d + (path && path.length < 30 ? path : ''); };

    /* ---------- Changing the list ---------- */
    function touch(site, part) {
      Object.assign(site, part, { updatedAt: Math.max(Date.now(), (site.updatedAt || 0) + 1) });
      dirty = true; keep(); t.changed(); syncSoon(1200);
    }
    // Returns the entry and whether it is new. A site saved before keeps its note and tags.
    function add(o) {
      const url = address(o.url); if (!url) return null;
      const old = all.find((s) => s.id === idOf(url));
      if (old && !old.deleted) return { site: old, fresh: false };
      const site = { id: idOf(url), url, title: tidy(o.title, 200) || nameOf(url), about: tidy(o.about, 400), note: '', tags: [], pinned: false, savedAt: Date.now(), openedAt: 0, updatedAt: old ? old.updatedAt : 0, deleted: false };
      all = all.filter((s) => s !== old).concat(site);
      touch(site, {});
      return { site, fresh: true };
    }
    function opened(id) { const s = all.find((x) => x.id === id); if (s) touch(s, { openedAt: Date.now() }); }

    // The page's own name and description, fetched the same way as articles
    async function lookUp(url) {
      const q = encodeURIComponent(url);
      for (const [go, read] of [
        ['https://api.allorigins.win/get?url=' + q, async (r) => { const d = await r.json(); return { html: d.contents, url: d.status && d.status.url }; }],
        ['https://corsproxy.io/?url=' + q, async (r) => ({ html: await r.text() })],
        ['https://api.codetabs.com/v1/proxy?quest=' + q, async (r) => ({ html: await r.text() })]
      ]) {
        try {
          const res = await t.fetchSlow(go, { method: 'GET' }, 9000); if (!res.ok) continue;
          const got = await read(res), d = got.html && pageDetails(got.html);
          if (d && d.title && !/^(just a moment|attention required|access denied|403|404)/i.test(d.title)) return Object.assign(d, { url: got.url });
        } catch (err) { /* the next way */ }
      }
      return null;
    }
    async function fillIn(site) {
      const was = { title: site.title, about: site.about }, d = await lookUp(site.url);
      const now = all.find((s) => s.id === site.id);
      if (!d || !now || now.deleted) return null;
      // A shortened link becomes the address it stands for
      const real = SHORT.test(new URL(now.url).hostname) && d.url && address(d.url);
      if (real && t.urlKey(real) !== t.urlKey(now.url)) {
        const made = add({ url: real, title: d.title, about: d.about });
        if (made.fresh) touch(made.site, { note: now.note, tags: now.tags, pinned: now.pinned });
        touch(now, { deleted: true });
        return made.site;
      }
      const part = {};
      if (now.title === was.title && d.title) part.title = tidy(d.title, 200);
      if (now.about === was.about && d.about) part.about = tidy(d.about, 400);
      if (Object.keys(part).length) touch(now, part);
      return now;
    }

    /* ---------- GitHub: read, join entry by entry, write ---------- */
    function syncSoon(wait) { if (!t.config()) return; clearTimeout(timer); timer = setTimeout(sync, wait); }
    async function once() {
      const cfg = t.config(), got = await t.readJson(cfg, PATH);
      if (got && !got.data) throw new Error('sites.json could not be read');
      const there = (got && got.data && Array.isArray(got.data.items) ? got.data.items : []).filter((s) => s && typeof s.id === 'string' && address(s.url));
      const joined = new Map(there.map((s) => [s.id, s]));
      let send = false;
      all.forEach((s) => { const r = joined.get(s.id); if (!r || (s.updatedAt || 0) > (r.updatedAt || 0)) { joined.set(s.id, s); send = true; } });
      const before = JSON.stringify(all), list = Array.from(joined.values());
      if (send) {
        const res = await fetch('https://api.github.com/repos/' + encodeURIComponent(cfg.owner) + '/' + encodeURIComponent(cfg.repo) + '/contents/' + PATH, {
          method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, t.headers(cfg.token)),
          body: JSON.stringify(Object.assign({ message: 'Update sites', branch: cfg.branch || 'main', content: t.toBase64(JSON.stringify({ version: 1, items: list }, null, 2)) }, got && got.sha ? { sha: got.sha } : null))
        });
        if (res.status === 409 || res.status === 422) return false; // another device wrote first: read again
        if (!res.ok) throw new Error('HTTP ' + res.status);
      }
      // Anything changed here while the request was under way is newer, and stays
      const mine = new Map(all.map((s) => [s.id, s]));
      let newer = false;
      list.forEach((r) => { const s = mine.get(r.id); if (!s || (r.updatedAt || 0) > (s.updatedAt || 0)) { if (s) Object.assign(s, r); else mine.set(r.id, r); } });
      mine.forEach((s) => { const r = joined.get(s.id); if (!r || (s.updatedAt || 0) > (r.updatedAt || 0)) newer = true; });
      all = Array.from(mine.values()); dirty = newer; again = again || newer; keep();
      if (JSON.stringify(all) !== before) t.changed();
      return true;
    }
    function sync() {
      if (!t.config() || !navigator.onLine) return Promise.resolve();
      if (syncing) { again = true; return syncing; }
      syncing = (async () => {
        try {
          for (let i = 0; i < 60 && t.busy(); i++) await new Promise((r) => setTimeout(r, 300));
          for (let n = 0; n < 6 && !(await once()); n++) await new Promise((r) => setTimeout(r, 300 * (n + 1) + Math.random() * 300));
        } catch (err) { if (dirty) syncSoon(60000); } finally { syncing = null; if (again) { again = false; syncSoon(800); } }
      })();
      return syncing;
    }

    /* ---------- The shelf ---------- */
    const when = (ms) => new Date(ms).toLocaleDateString(undefined, Object.assign({ day: 'numeric', month: 'short' }, new Date(ms).getFullYear() === new Date().getFullYear() ? null : { year: 'numeric' }));
    function shown() {
      const q = t.query().trim().toLowerCase();
      return live().filter((s) => (!tag || (s.tags || []).includes(tag)) && (!q || [s.title, s.url, s.about, s.note, (s.tags || []).join(' ')].join(' ').toLowerCase().includes(q)))
        .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (b.savedAt || 0) - (a.savedAt || 0));
    }
    function row(s) {
      const e = t.esc, d = t.domain(s.url), letter = (Array.from(s.title.replace(/^(the|a|an)\s+/i, '').replace(/[^\p{L}\p{N}]/gu, ''))[0] || '•').toUpperCase(), ink = t.ink(s.title);
      const link = `href="${e(s.url)}" target="_blank" rel="noopener noreferrer" data-st-open="${e(s.id)}"`;
      return `<li class="st-row">
        <a ${link} class="st-tile" style="background:${ink.ground};color:${ink.type}" tabindex="-1" aria-hidden="true">${e(letter)}</a>
        <div class="min-w-0">
          <a ${link} class="st-title">${e(s.title)}</a>
          <div class="st-where">${e(d)}${s.openedAt ? ', last opened ' + e(when(s.openedAt)) : ', saved ' + e(when(s.savedAt)) + ', not opened yet'}</div>
          ${s.about ? `<div class="st-about">${e(s.about)}</div>` : ''}
          ${s.note ? `<div class="st-note">${e(s.note)}</div>` : ''}
          ${(s.tags || []).length ? `<div class="st-tags">${s.tags.map((x) => `<button type="button" class="tag-chip" data-st-tag="${e(x)}">#${e(x)}</button>`).join('')}</div>` : ''}
        </div>
        <div class="st-do">
          <button type="button" class="icon-btn rounded-lg flex items-center justify-center" data-st-pin="${e(s.id)}" aria-pressed="${Boolean(s.pinned)}" title="${s.pinned ? 'Stop keeping on top' : 'Keep on top'}" aria-label="Keep ${e(s.title)} on top">${PIN.replace('FILL', s.pinned ? 'currentColor' : 'none')}</button>
          <button type="button" class="icon-btn rounded-lg flex items-center justify-center" data-st-edit="${e(s.id)}" title="Edit" aria-label="Edit ${e(s.title)}">${PENCIL}</button>
        </div></li>`;
    }
    function render() {
      const sites = live(), list = shown(), counts = new Map();
      sites.forEach((s) => (s.tags || []).forEach((x) => counts.set(x, (counts.get(x) || 0) + 1)));
      if (tag && !counts.has(tag)) tag = '';
      const chips = Array.from(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      t.root.innerHTML = `
        <div class="st-bar">
          <button type="button" class="px-3.5 rounded-lg text-sm font-medium border border-theme text-sub hover:text-main" data-st-help aria-expanded="${helping}">One-click saving</button>
        </div>
        ${helping ? `<div class="st-help"><div>On a computer, drag this button to your browser’s bookmarks bar. Then press it on any website to keep that site here.</div>
          <a class="btn-accent" data-st-mark href="${t.esc('javascript:' + encodeURIComponent('(' + collector.toString() + ')(' + JSON.stringify(t.steepUrl) + ')'))}">Keep in Steep</a>
          <div>If the bookmarks bar is hidden, press Ctrl + Shift + B, or Cmd + Shift + B on a Mac. On a phone, copy the site’s address and use “Add a site”.</div></div>` : ''}
        ${chips.length ? `<div class="flex flex-wrap items-center gap-1.5 mb-3" aria-label="Filter by tag"><button type="button" class="tag-chip${tag ? '' : ' active'}" data-st-tag="">All</button>${chips.map(([x, n]) => `<button type="button" class="tag-chip${x === tag ? ' active' : ''}" data-st-tag="${t.esc(x)}">#${t.esc(x)} <span class="opacity-60">${n}</span></button>`).join('')}</div>` : ''}
        ${list.length ? `<ul class="st-list">${list.map(row).join('')}</ul>` : `<div class="st-empty"><h2 class="text-base font-semibold text-main mb-1">${sites.length ? 'No matching sites' : 'Keep the websites you want to return to'}</h2><p class="text-sm text-sub max-w-sm mx-auto">${sites.length ? 'Try another word, or choose All.' : 'Archives, reading lists, collections, anything you would rather visit than read once. Add one, or paste a whole list of links.'}</p>${sites.length ? '' : '<button type="button" class="btn-accent h-9 px-4 rounded-lg text-sm font-medium mt-5" data-st-add>Add a site</button>'}</div>`}`;
    }

    /* ---------- Adding and editing ---------- */
    let box = null;
    function close() { if (!box) return; const was = box.was; box.remove(); box = null; if (was && was.focus) was.focus({ preventScroll: true }); }
    function open(html) {
      close(); box = document.createElement('div'); box.was = document.activeElement;
      box.className = 'st-back'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Site'); box.innerHTML = html;
      box.addEventListener('mousedown', (e) => { if (e.target === box && !box.changed) close(); });
      box.addEventListener('input', () => { if (box) box.changed = true; });
      box.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') close();
        if (e.key === 'Tab') { const f = [...box.querySelectorAll('button, input, textarea')].filter((n) => n.offsetParent); if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); } }
      });
      document.body.appendChild(box);
      return box;
    }
    function openAdd(text) {
      const b = open(`<form class="st-form"><h2>Add a site</h2>
        <label for="stUrl">Address, or several at once</label><textarea id="stUrl" class="input-field" rows="3" placeholder="https://" autocapitalize="off" spellcheck="false"></textarea>
        <p class="st-say" role="status">You can paste a whole post or reading list. Steep picks out the links.</p>
        <div class="st-end"><button type="button" class="text-sub" data-st-cancel>Cancel</button><button type="submit" class="btn-accent">Add</button></div></form>`);
      const input = b.querySelector('#stUrl'), say = b.querySelector('.st-say'), go = b.querySelector('[type=submit]');
      input.value = text || ''; input.focus();
      const count = () => { const n = addresses(input.value).length; go.textContent = n > 1 ? 'Add ' + n + ' sites' : 'Add'; }; input.addEventListener('input', count); count();
      b.querySelector('[data-st-cancel]').onclick = close;
      b.querySelector('form').onsubmit = (e) => {
        e.preventDefault();
        const urls = addresses(input.value);
        if (!urls.length) { say.textContent = 'There is no web address in that. It should look like https://example.com.'; input.focus(); return; }
        const made = urls.map((url) => add({ url })), fresh = made.filter((m) => m && m.fresh).map((m) => m.site);
        if (urls.length === 1) { openEdit(made[0].site.id, made[0].fresh ? 'Saved' : 'Already in your sites'); if (made[0].fresh) fillIn(made[0].site).then(refill); return; }
        close();
        const had = urls.length - fresh.length;
        t.toast((fresh.length ? fresh.length + ' site' + (fresh.length === 1 ? '' : 's') + ' added' : 'Nothing new') + (had ? '. ' + had + ' already here' : ''));
        (async () => { for (const s of fresh) await fillIn(s); })(); // one by one, to go easy on the services that look pages up
      };
    }
    // The page's details have arrived while its form is open: put them in, unless you have typed there
    function refill(site) {
      if (!box || !box.site || !site) return;
      if (box.site !== site.id) { if (box.fromShort) box.site = site.id; else return; }
      const f = box.querySelector('#stTitle'); if (f.value === box.title) { f.value = site.title; box.title = site.title; }
      box.querySelector('.st-say').textContent = t.domain(site.url);
    }
    function openEdit(id, heading, small) {
      const s = all.find((x) => x.id === id); if (!s) return;
      const e = t.esc, b = open(`<form class="st-form"><h2>${e(heading || 'Edit site')}</h2>
        <label for="stTitle">Name</label><input id="stTitle" type="text" class="input-field" value="${e(s.title)}" required maxlength="200">
        <p class="st-say">${e(t.domain(s.url))}</p>
        <label for="stNote">Why come back to it?</label><textarea id="stNote" class="input-field" rows="3" placeholder="A line to your future self">${e(s.note)}</textarea>
        <label for="stTags">Tags, separated by commas</label><input id="stTags" type="text" class="input-field" list="stTagList" autocomplete="off" autocapitalize="off" value="${e((s.tags || []).join(', '))}"><datalist id="stTagList">${Array.from(new Set(live().flatMap((x) => x.tags || []))).map((x) => `<option value="${e(x)}"></option>`).join('')}</datalist>
        <div class="st-end"><button type="button" class="text-sub" data-st-remove>Remove</button><button type="submit" class="btn-accent">Done</button></div></form>`);
      b.site = s.id; b.title = s.title; b.fromShort = SHORT.test(new URL(s.url).hostname);
      b.querySelector(heading ? '#stNote' : '#stTitle').focus();
      const finish = async (words) => { close(); t.toast(words); if (small) { clearTimeout(timer); await Promise.race([sync(), new Promise((r) => setTimeout(r, 9000))]); window.close(); } };
      b.querySelector('[data-st-remove]').onclick = () => {
        const now = all.find((x) => x.id === b.site); touch(now, { deleted: true });
        finish('Site removed');
      };
      b.querySelector('form').onsubmit = (ev) => {
        ev.preventDefault();
        const now = all.find((x) => x.id === b.site), part = { title: tidy(b.querySelector('#stTitle').value, 200) || now.title, note: b.querySelector('#stNote').value.trim().slice(0, 2000), tags: t.tagList(b.querySelector('#stTags').value) };
        if (part.title !== now.title || part.note !== now.note || part.tags.join() !== (now.tags || []).join()) touch(now, part);
        finish(heading === 'Saved' ? 'Site saved' : 'Done');
      };
    }

    t.root.addEventListener('click', (e) => {
      const at = (k) => { const n = e.target.closest('[data-st-' + k + ']'); return n && n.getAttribute('data-st-' + k); };
      const link = at('open'); if (link) { setTimeout(() => opened(link), 50); return; }
      if (e.target.closest('[data-st-mark]')) { e.preventDefault(); t.toast('Drag this button up to your bookmarks bar'); return; }
      if (at('add') !== null) { openAdd(); return; }
      if (at('help') !== null) { helping = !helping; render(); t.root.querySelector('[data-st-help]').focus(); return; }
      const x = at('tag'); if (x !== null) { tag = x === tag ? '' : x; render(); return; }
      const pin = at('pin'); if (pin) { const s = all.find((y) => y.id === pin); touch(s, { pinned: !s.pinned }); const b = t.root.querySelector('[data-st-pin="' + pin + '"]'); if (b) b.focus(); return; }
      const edit = at('edit'); if (edit) openEdit(edit);
    });
    t.root.addEventListener('auxclick', (e) => { const n = e.target.closest('[data-st-open]'); if (n && e.button === 1) opened(n.getAttribute('data-st-open')); });
    window.addEventListener('storage', (e) => { // the small window of the one-click button saved something
      if (e.key !== KEY || !e.newValue) return;
      try { const s = JSON.parse(e.newValue), mine = new Map(all.map((x) => [x.id, x])); s.items.forEach((r) => { const m = mine.get(r.id); if (!m || r.updatedAt > m.updatedAt) mine.set(r.id, r); }); all = Array.from(mine.values()); t.changed(); } catch (err) { /* the next sync brings it */ }
    });

    return {
      count: () => live().length, render, openAdd, sync, syncSoon, isOpen: () => Boolean(box),
      // A site you have not been to yet comes first
      random() {
        const list = shown(), fresh = list.filter((s) => !s.openedAt), pool = fresh.length ? fresh : list;
        if (!pool.length) { t.toast('No sites here yet'); return; }
        const s = pool[Math.floor(Math.random() * pool.length)]; window.open(s.url, '_blank', 'noopener'); opened(s.id);
      },
      // From the one-click button, or from a link that turned out not to be an article
      receive(o) {
        const made = add(o); if (!made) { t.toast('That is not a web address Steep can keep'); return; }
        openEdit(made.site.id, made.fresh ? 'Saved' : 'Already in your sites', o.small);
        if (made.fresh && !o.title) fillIn(made.site).then(refill);
      }
    };
  };
})();
