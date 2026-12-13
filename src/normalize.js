// Tidies book titles and author names so the SAME book or author written in
// different ways can be recognised as one.
//   "The Italian"                                     -> "italian"
//   "The Italian: or, The Confessional of the Black..." -> "italian"
//   "Austen, Jane, 1775-1817" and "Jane Austen"       -> surname "austen"
// Used to find books that are on two sites (scripts/crawl-authors.js, scripts/show-overlap.js).

// Lower case, no accents ("Brontë" -> "bronte"), only letters/digits and single spaces.
function simplify(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // remove accent marks
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// The main title only: cut the subtitle (after ":" or ";" or " or, "), drop "the/a/an" at the start.
function normalizeTitle(title) {
  const main = String(title || '').split(/[:;]|,\s+or,?\s/i)[0];
  return simplify(main).replace(/^(the|a|an) /, '');
}

// The family name of an author, written either way:
//   "Jane Austen" -> "austen", "H. G. Wells" -> "wells", "Austen, Jane, 1775-1817" -> "austen"
function surname(name) {
  const text = String(name || '').trim();
  if (text.includes(',')) return simplify(text.split(',')[0]).split(' ').pop(); // "Austen, Jane"
  const words = simplify(text)
    .split(' ')
    .filter((w) => !['jr', 'sr', 'ii', 'iii'].includes(w));
  return words.pop() || '';
}

module.exports = { simplify, normalizeTitle, surname };
