// Word meanings from Wiktionary for the Pencil page. The same rules as "Word meanings" in index.html: change both together.
// Only the word itself is sent, and only when a meaning is asked for.

// A single word, or a short phrase like "to wit". Longer selections are passages, not lookups.
export function lookupWord(text) {
  const t = String(text || '').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{M}]+|[^\p{L}\p{M}]+$/gu, '').replace(/’/g, "'").replace(/'s$/, '');
  return t && t.length <= 40 && t.split(' ').length <= 3 && !/[.!?;:,।"“”]/.test(t) ? t : '';
}

// Capitalised in the middle of ordinary text usually means a person or a place
export const isName = (text) => /^\p{Lu}[\p{L}\p{M}'’.-]*( \p{Lu}[\p{L}\p{M}'’.-]*){0,3}$/u.test(String(text || '').trim());

const meaningCache = new Map();
async function wiktionaryEntry(word) {
  if (meaningCache.has(word)) return meaningCache.get(word);
  const res = await fetch('https://en.wiktionary.org/api/rest_v1/page/definition/' + encodeURIComponent(word.replace(/ /g, '_')));
  if (!res.ok && res.status !== 404) throw new Error('unavailable');
  const data = res.ok ? await res.json() : null;
  meaningCache.set(word, data);
  return data;
}

function readSenses(data, langs) {
  const lang = langs.find((l) => data && data[l]) || Object.keys(data || {})[0];
  if (!lang) return null;
  let base = '';
  const groups = data[lang].map((g) => ({
    part: g.partOfSpeech,
    senses: (g.definitions || []).map((d) => {
      const box = new DOMParser().parseFromString(d.definition || '', 'text/html');
      box.querySelectorAll('style, script, .mw-reflink-text, sup.reference').forEach((x) => x.remove());
      const link = box.querySelector('.form-of-definition-link a[href^="/wiki/"]');
      const text = box.body.textContent.replace(/\s+/g, ' ').trim();
      if (link && text && !base) {
        try { base = decodeURIComponent(link.getAttribute('href').slice(6).split('#')[0]).replace(/_/g, ' '); } catch (err) { /* odd link: ignore */ }
      }
      return { text, form: Boolean(link) };
    }).filter((d) => d.text)
  })).filter((g) => g.senses.length);
  const onlyForms = groups.length > 0 && groups.every((g) => g.senses.every((d) => d.form));
  return groups.length ? { lang, language: data[lang][0].language, groups, base: onlyForms ? base : '' } : null;
}

export async function findMeaning(word, langHint) {
  const hindi = /[\u0900-\u097f]/.test(word);
  const hint = String(langHint || '').slice(0, 2).toLowerCase();
  const langs = [hint, hindi ? 'hi' : 'en', hindi ? 'sa' : 'fr'].filter(Boolean);
  const tries = Array.from(new Set([word, word.toLowerCase()]));
  if (!isName(word)) tries.reverse();
  else tries.sort((a) => (a === word.toLowerCase() ? -1 : 1)); // "Cavillers" opening a sentence is still a plain word
  let found = null;
  let title = word;
  for (const t of tries) {
    found = readSenses(await wiktionaryEntry(t), langs);
    if (found) { title = t; break; }
  }
  // "plural of caviller" is no help on its own: follow it to the word that carries the meaning
  const path = [title];
  for (let hop = 0; found && found.base && hop < 3 && !path.includes(found.base); hop++) {
    const next = readSenses(await wiktionaryEntry(found.base), [found.lang]);
    if (!next || next.lang !== found.lang) break;
    path.push(found.base);
    next.base = next.base || '';
    found = next;
  }
  if (found) return { found, path, url: 'https://en.wiktionary.org/wiki/' + encodeURIComponent(path[path.length - 1]) };
  if (hindi) {
    const res = await fetch('https://hi.wiktionary.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&origin=*&titles=' + encodeURIComponent(word));
    const pages = res.ok ? Object.values(((await res.json()).query || {}).pages || {}) : [];
    const text = ((pages[0] || {}).extract || '').replace(/^=+.*=+$/gm, '').replace(/\n{2,}/g, '\n').trim();
    if (text) return { text: text.length > 700 ? text.slice(0, 700) + '...' : text, path: [word], url: 'https://hi.wiktionary.org/wiki/' + encodeURIComponent(word) };
  }
  return null;
}
