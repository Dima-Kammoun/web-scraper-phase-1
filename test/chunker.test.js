// Tests for cutting pages into pieces (src/chunker.js), using a real saved page (no internet needed).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { cleanHtml } = require('../src/cleaner');
const { chunkDocument, MAX_CHARS } = require('../src/chunker');
const { normalizeTitle, surname } = require('../src/normalize');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('cuts a real Standard Ebooks page on its headings, with heading paths', () => {
  const doc = cleanHtml(fixture('standardebooks-book.html'), 'standardebooks', 'https://standardebooks.org/ebooks/x/y');
  const chunks = chunkDocument(doc, 'section');
  assert.ok(chunks.length > 2);
  // The first piece holds the Phase 1 fields (author, subjects...).
  assert.strictEqual(chunks[0].headingPath, `${doc.title} > Book details`);
  assert.match(chunks[0].text, /Author: /);
  // Every piece starts with its heading path, which starts with the book title.
  for (const c of chunks) {
    assert.ok(c.headingPath.startsWith(doc.title), c.headingPath);
    assert.ok(c.text.startsWith(c.headingPath));
  }
});

test('a heading starts a new piece, and sub-headings keep their parent in the path', () => {
  const doc = {
    title: 'Emma',
    fields: {},
    blocks: [
      { type: 'heading', level: 1, text: 'Emma' },
      { type: 'heading', level: 2, text: 'Description' },
      { type: 'paragraph', text: 'Emma Woodhouse is handsome, clever and rich.' },
      { type: 'heading', level: 2, text: 'Characters' },
      { type: 'heading', level: 3, text: 'Main' },
      { type: 'list', ordered: false, items: ['Emma', 'Mr Knightley'] },
    ],
  };
  const chunks = chunkDocument(doc, 'section');
  assert.deepStrictEqual(
    chunks.map((c) => c.headingPath),
    ['Emma > Description', 'Emma > Characters > Main']
  );
  assert.match(chunks[1].text, /- Emma\n- Mr Knightley/);
});

test('website furniture sections (Read free, Improve this ebook...) are not kept', () => {
  const doc = {
    title: 'Emma',
    fields: {},
    blocks: [
      { type: 'heading', level: 2, text: 'Description' },
      { type: 'paragraph', text: 'Emma Woodhouse is handsome, clever and rich.' },
      { type: 'heading', level: 2, text: 'Read free' },
      { type: 'heading', level: 3, text: 'Download for ereaders' },
      { type: 'list', ordered: false, items: ['epub', 'azw3'] },
      { type: 'heading', level: 2, text: 'Improve this ebook' },
      { type: 'paragraph', text: 'Anyone can contribute to make a Standard Ebook better.' },
    ],
  };
  const text = chunkDocument(doc, 'section').map((c) => c.text).join('\n');
  assert.match(text, /handsome, clever and rich/);
  assert.doesNotMatch(text, /epub|contribute/);
});

test('a big table is cut only between rows, never inside a row', () => {
  const rows = Array.from({ length: 80 }, (_, i) => [`Row ${i}`, 'x'.repeat(40), `end ${i}`]);
  const doc = { title: 'T', fields: {}, blocks: [{ type: 'table', headers: ['Name', 'Value', 'End'], rows }] };
  const chunks = chunkDocument(doc, 'section');
  assert.ok(chunks.length > 1, 'the table should need several pieces');
  const allLines = chunks.flatMap((c) => c.text.split('\n').slice(1)); // skip the heading line
  assert.strictEqual(allLines.length, 80); // 80 rows -> exactly 80 whole lines
  allLines.forEach((line, i) => assert.ok(line.startsWith(`Name: Row ${i};`) && line.endsWith(`End: end ${i}`)));
});

test('a very long paragraph is cut between sentences, and no piece is too long', () => {
  const sentence = 'The monk had a terrible secret that nobody knew. ';
  const doc = { title: 'The Italian', fields: {}, blocks: [{ type: 'paragraph', text: sentence.repeat(100) }] };
  for (const mode of ['section', 'merged']) {
    const chunks = chunkDocument(doc, mode);
    assert.ok(chunks.length > 1);
    for (const c of chunks) {
      assert.ok(c.text.length <= MAX_CHARS[mode] + 100, `${mode} piece too long: ${c.text.length}`);
      assert.ok(c.text.trim().endsWith('knew.'), 'a piece should end at the end of a sentence');
    }
  }
});

test("'merged' mode makes fewer, bigger pieces that keep each part's heading", () => {
  const doc = cleanHtml(fixture('standardebooks-book.html'), 'standardebooks', 'https://standardebooks.org/ebooks/x/y');
  const section = chunkDocument(doc, 'section');
  const merged = chunkDocument(doc, 'merged');
  assert.ok(merged.length < section.length, `${merged.length} should be < ${section.length}`);
  assert.match(merged[0].text, /Book details:\n/);
});

test('the same text always gets the same fingerprint (hash)', () => {
  const doc = { title: 'Emma', fields: { author: 'Jane Austen' }, blocks: [] };
  assert.strictEqual(chunkDocument(doc)[0].contentHash, chunkDocument(doc)[0].contentHash);
  const other = { title: 'Emma', fields: { author: 'J. Austen' }, blocks: [] };
  assert.notStrictEqual(chunkDocument(doc)[0].contentHash, chunkDocument(other)[0].contentHash);
});

test('titles and author names are tidied so the same book is recognised on two sites', () => {
  assert.strictEqual(normalizeTitle('The Italian'), normalizeTitle('The Italian: or, The Confessional of the Black Penitents'));
  assert.strictEqual(normalizeTitle('Brontë'), 'bronte');
  assert.strictEqual(surname('Jane Austen'), 'austen');
  assert.strictEqual(surname('Austen, Jane, 1775-1817'), 'austen');
  assert.strictEqual(surname('H. G. Wells'), 'wells');
});
