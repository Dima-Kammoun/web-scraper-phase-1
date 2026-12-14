// Track 2, part 1: reads the book facts that sit in FIXED SPOTS of a page (no AI).
// The spots were already found by src/siteRules.js when the page was crawled, and saved in documents.fields.
// This file only turns those fields into clean records: book, authors, subjects, and the page's own facts.
//   extractFacts(doc) -> { book, authors, subjects, source, description } or null
// It is a pure function (no database), so it is easy to test.
const { simplify, normalizeTitle } = require('./normalize');

// Sites with selector rules. The local demo site has none, so it is skipped.
const SITES = ['standardebooks', 'onlinebooks', 'books'];

// Words in an author string that are not part of the name: "Doyle, Arthur Conan, Sir, 1859-1930".
const TITLE_WORDS = /^(sir|saint|lady|lord|dame|jr\.?|sr\.?|ed\.?|editor|translator|tr\.?|illustrator|active .*|fl\. .*|ca\. .*|\d+(st|nd|rd|th) century)$/i;

// "1775-1817" -> {1775, 1817}, "1775-" -> {1775, null}, "-1817" -> {null, 1817}, "b. 1890" / "d. 1890".
function parseYears(part) {
  const p = part.trim();
  let m = p.match(/^(\d{3,4})?\s*-\s*(\d{3,4})?$/);
  if (m && (m[1] || m[2])) return { birthYear: m[1] ? +m[1] : null, deathYear: m[2] ? +m[2] : null };
  m = p.match(/^(b|born|d|died)\.?\s*(\d{3,4})$/i);
  if (m) return /^b/i.test(m[1]) ? { birthYear: +m[2], deathYear: null } : { birthYear: null, deathYear: +m[2] };
  return null;
}

// One author, written either way, becomes the same key:
//   "Austen, Jane, 1775-1817" -> name "Jane Austen", key "austen jane", born 1775, died 1817
//   "Jane Austen"             -> name "Jane Austen", key "austen jane"
//   "Haggard, H. Rider (Henry Rider), 1856-1925" and "H. Rider Haggard" -> key "haggard h rider"
function parseAuthor(raw) {
  const text = String(raw || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  let family;
  let given = '';
  let years = { birthYear: null, deathYear: null };

  if (text.includes(',')) {
    const parts = text.split(',').map((s) => s.trim()).filter(Boolean);
    family = parts.shift();
    for (const part of parts) {
      const y = parseYears(part);
      if (y) years = y;
      else if (!TITLE_WORDS.test(part) && !given) given = part;
    }
  } else {
    const words = text.split(' ');
    while (words.length > 1 && /^(jr\.?|sr\.?|ii|iii)$/i.test(words[words.length - 1])) words.pop();
    family = words.pop();
    given = words.join(' ');
  }
  const nameKey = simplify(`${family} ${given}`);
  if (!nameKey) return null;
  if (years.birthYear && years.deathYear && years.deathYear < years.birthYear) years = { birthYear: null, deathYear: null };
  return {
    name: given ? `${given} ${family}` : family,
    nameKey,
    familyKey: simplify(family),
    lastKey: simplify(family).split(' ').pop(), // "Van Dine" -> "dine", "Le Fanu" -> "fanu"
    ...years,
    supportingText: String(raw).trim(),
  };
}

// Rule 2 (looser), used ONLY for two names found on the SAME book (see src/entityStore.js):
// same last name, and the other name words fit together. A word fits a word if it is equal, or if
// one is the first letter of the other ("m" fits "mikhail"). Titles like "Mrs." or "Baroness" are ignored.
//   "M. Artsybashev" + "Mikhail Artsybashev"       -> same person
//   "Baroness Orczy" + "Orczy, Emmuska Orczy"     -> same person (no first name on one side)
//   "Jacob Grimm"    + "Wilhelm Grimm"            -> NOT the same ("jacob" does not fit "wilhelm")
const NAME_TITLES = new Set(['mr', 'mrs', 'miss', 'ms', 'dr', 'prof', 'baroness', 'baron', 'count', 'countess', 'sir', 'lady', 'lord', 'dame', 'rev']);
const wordsFit = (x, y) => x === y || (x.length === 1 && y.startsWith(x)) || (y.length === 1 && x.startsWith(y));

function looseSameAuthor(author, otherNameKey) {
  const other = String(otherNameKey).split(' ').filter((w) => w && !NAME_TITLES.has(w));
  const at = other.indexOf(author.lastKey);
  if (!author.lastKey || at === -1) return false;
  other.splice(at, 1);
  const mine = author.nameKey.split(' ').filter((w) => w && !NAME_TITLES.has(w));
  mine.splice(mine.indexOf(author.lastKey), 1);
  const [short, long] = mine.length <= other.length ? [mine, other] : [other, mine];
  const left = [...long];
  for (const w of short) {
    const i = left.findIndex((x) => wordsFit(w, x));
    if (i === -1) return false;
    left.splice(i, 1);
  }
  return true;
}

const splitAuthors = (text) => String(text || '').split(/\s*;\s*/).filter(Boolean);

// A number only if it really is one (typed columns must not get "abc").
const num = (v) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

function extractFacts(doc) {
  if (!SITES.includes(doc.site) || !doc.title) return null;
  const f = doc.fields || {};

  const authors = [];
  for (const raw of splitAuthors(f.author)) {
    const a = parseAuthor(raw);
    if (a && !authors.some((x) => x.nameKey === a.nameKey)) authors.push(a);
  }

  const subjects = [];
  const addSubject = (kind, name) => {
    const nameKey = simplify(name);
    if (nameKey && !subjects.some((s) => s.kind === kind && s.nameKey === nameKey)) {
      subjects.push({ kind, name: String(name).trim(), nameKey, supportingText: String(name).trim() });
    }
  };
  for (const s of f.subjects || []) addSubject('subject', s);
  // Books to Scrape puts junk like "Default" or "Add a comment" in the category spot for some books.
  if (f.category && !/^(default|add a comment)$/i.test(f.category)) addSubject('category', f.category);

  // The page's own typed facts, and the field values they were read from (the proof).
  const source = {
    wordCount: num(f.wordCount),
    readingEase: num(f.readingEase),
    callNumber: f.callNumber || null,
    price: num(f.price),
    currency: f.price !== undefined ? f.currency || null : null,
    inStock: num(f.inStock),
    rating: num(f.rating),
    upc: f.upc || null,
  };
  const proof = ['author', 'wordCount', 'readingEase', 'callNumber', 'price', 'inStock', 'rating', 'upc']
    .filter((k) => f[k] !== undefined && f[k] !== '')
    .map((k) => `${k}: ${f[k]}`);
  source.supportingText = [`title: ${doc.title}`, ...proof].join('; ');

  return {
    book: { title: doc.title, titleKey: normalizeTitle(doc.title), authorKey: authors[0]?.lastKey || '' },
    authors,
    subjects,
    source,
    description: f.summary || '', // only Standard Ebooks has one; the AI reads it (src/extractLlm.js)
  };
}

module.exports = { looseSameAuthor, extractFacts, parseAuthor, parseYears, SITES };
