// Tests for the fixed-spot fact reader (src/extract.js). No database or AI needed.
const test = require('node:test');
const assert = require('node:assert');
const { extractFacts, parseAuthor, looseSameAuthor } = require('../src/extract');

test('"Austen, Jane, 1775-1817" and "Jane Austen" become the same author', () => {
  const a = parseAuthor('Austen, Jane, 1775-1817');
  const b = parseAuthor('Jane Austen');
  assert.strictEqual(a.nameKey, 'austen jane');
  assert.strictEqual(b.nameKey, a.nameKey);
  assert.strictEqual(a.name, 'Jane Austen');
  assert.deepStrictEqual([a.birthYear, a.deathYear], [1775, 1817]);
  assert.deepStrictEqual([b.birthYear, b.deathYear], [null, null]);
});

test('titles, brackets and "active" are not part of the name', () => {
  assert.strictEqual(parseAuthor('Doyle, Arthur Conan, Sir, 1859-1930').nameKey, parseAuthor('Arthur Conan Doyle').nameKey);
  assert.strictEqual(parseAuthor('Haggard, H. Rider (Henry Rider), 1856-1925').nameKey, parseAuthor('H. Rider Haggard').nameKey);
  const m = parseAuthor('Malory, Thomas, Sir, active 15th century');
  assert.strictEqual(m.name, 'Thomas Malory');
  assert.strictEqual(m.birthYear, null);
});

test('the same book on two sites gets the same book key', () => {
  const se = extractFacts({ site: 'standardebooks', title: 'Pride and Prejudice', fields: { author: 'Jane Austen', wordCount: 121970, subjects: ['Fiction'], summary: 'A Regency-era novel.' } });
  const obp = extractFacts({ site: 'onlinebooks', title: 'Pride and Prejudice', fields: { author: 'Austen, Jane, 1775-1817', callNumber: 'PR4034 .P7', subjects: ['Courtship -- Fiction'] } });
  assert.deepStrictEqual(se.book, { title: 'Pride and Prejudice', titleKey: 'pride and prejudice', authorKey: 'austen' });
  assert.deepStrictEqual(obp.book, se.book);
  assert.strictEqual(se.source.wordCount, 121970);
  assert.strictEqual(obp.source.callNumber, 'PR4034 .P7');
  assert.strictEqual(se.description, 'A Regency-era novel.');
  assert.match(obp.source.supportingText, /Austen, Jane, 1775-1817/);
});

test('two authors on one page, and Books to Scrape facts are typed', () => {
  const two = extractFacts({ site: 'standardebooks', title: 'The Inheritors', fields: { author: 'Joseph Conrad; Ford Madox Ford' } });
  assert.deepStrictEqual(two.authors.map((a) => a.name), ['Joseph Conrad', 'Ford Madox Ford']);
  const bts = extractFacts({ site: 'books', title: 'A Light in the Attic', fields: { price: 51.77, currency: 'GBP', rating: 3, inStock: 22, category: 'Poetry', upc: 'a897fe39b1053632' } });
  assert.strictEqual(bts.source.price, 51.77);
  assert.strictEqual(bts.source.rating, 3);
  assert.deepStrictEqual(bts.subjects.map((s) => [s.kind, s.name]), [['category', 'Poetry']]);
  assert.strictEqual(extractFacts({ site: 'books', title: 'X', fields: { category: 'Default' } }).subjects.length, 0);
});

test('pages from sites without rules are skipped', () => {
  assert.strictEqual(extractFacts({ site: 'demo', title: 'The Time Machine', fields: {} }), null);
});

test('a surname with "Van" or "Le" still gives the same book key on both sites', () => {
  const se = extractFacts({ site: 'standardebooks', title: 'The Benson Murder Case', fields: { author: 'S. S. Van Dine' } });
  const obp = extractFacts({ site: 'onlinebooks', title: 'The Benson Murder Case', fields: { author: 'Van Dine, S. S., 1888-1939' } });
  assert.strictEqual(se.book.authorKey, 'dine');
  assert.deepStrictEqual(obp.book, se.book);
});

test('rule 2: first names that fit are the same person, different first names are not', () => {
  const same = [
    ['M. Artsybashev', 'artsybashev mikhail'],
    ['Baroness Orczy', 'orczy emmuska orczy'],
    ['Mrs. Oliphant', 'oliphant margaret'],
    ['P.-J. Proudhon', 'proudhon pierre joseph'],
    ['Matthew Henson', 'henson matthew alexander'],
    ['S. S. Van Dine', 'van dine s s'],
  ];
  for (const [raw, other] of same) assert.ok(looseSameAuthor(parseAuthor(raw), other), `${raw} = ${other}`);
  const different = [
    ['Jacob Grimm', 'grimm wilhelm'],
    ['Henry James', 'james william'],
    ['Godfrey R. Benson', 'benson stella'],
    ['Jane Austen', 'wilde oscar'],
  ];
  for (const [raw, other] of different) assert.ok(!looseSameAuthor(parseAuthor(raw), other), `${raw} != ${other}`);
});
