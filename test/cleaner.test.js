// Tests for HTML cleaning, using real pages saved in test/fixtures (no internet needed).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { cleanHtml } = require('../src/cleaner');
const { validateDocument } = require('../src/validate');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const allText = (doc) => JSON.stringify(doc.blocks);

test('removes scripts, styles, menus, footers and ads', () => {
  const html = `<html><head><title>T</title><style>p{color:red}</style></head><body>
    <nav><a href="/">Home</a></nav><div class="ad">BUY NOW</div>
    <main><h1>Hello</h1><p>Real text.</p><script>alert(1)</script></main>
    <footer>Copyright</footer></body></html>`;
  const doc = cleanHtml(html, 'demo');
  const text = allText(doc);
  for (const junk of ['Home', 'BUY NOW', 'alert', 'color:red', 'Copyright']) {
    assert.ok(!text.includes(junk), `"${junk}" should have been removed`);
  }
  assert.deepStrictEqual(doc.blocks, [
    { type: 'heading', level: 1, text: 'Hello' },
    { type: 'paragraph', text: 'Real text.' },
  ]);
});

test('keeps headings, paragraphs, lists and tables as separate blocks, in order', () => {
  const html = `<body><main>
    <h2>Chapters</h2><ol><li>One</li><li>Two</li></ol>
    <p>Some   text
       on two lines.</p>
    <table><tr><th>Format</th><th>Price</th></tr><tr><td>Paper</td><td>4.99</td></tr></table>
  </main></body>`;
  const doc = cleanHtml(html, 'demo');
  assert.deepStrictEqual(doc.blocks, [
    { type: 'heading', level: 2, text: 'Chapters' },
    { type: 'list', ordered: true, items: ['One', 'Two'] },
    { type: 'paragraph', text: 'Some text on two lines.' },
    { type: 'table', headers: ['Format', 'Price'], rows: [['Paper', '4.99']] },
  ]);
});

test('books.toscrape: title, price, rating and the info table', () => {
  const doc = cleanHtml(fixture('books-book.html'), 'books');
  assert.strictEqual(doc.title, 'A Light in the Attic');
  assert.strictEqual(doc.fields.price, 51.77);
  assert.strictEqual(doc.fields.rating, 3);
  assert.strictEqual(doc.fields.inStock, 22);
  assert.strictEqual(doc.fields.category, 'Poetry');
  const table = doc.blocks.find((b) => b.type === 'table');
  assert.deepStrictEqual(table.rows[0], ['UPC', 'a897fe39b1053632']);
  assert.ok(!allText(doc).includes('demo website'), 'warning banner removed');
});

test('Standard Ebooks: title, author, word count; donation box removed', () => {
  const doc = cleanHtml(fixture('standardebooks-book.html'), 'standardebooks');
  assert.strictEqual(doc.title, 'Pride and Prejudice');
  assert.strictEqual(doc.fields.author, 'Jane Austen');
  assert.strictEqual(doc.fields.wordCount, 121970);
  assert.ok(allText(doc).includes('enduring novels'), 'description kept');
  assert.ok(!allText(doc).includes('new patrons'), 'donation box removed');
  assert.ok(!allText(doc).includes('More free fiction ebooks'), 'carousel removed');
});

test('Online Books Page: title, author, subject; bottom menus removed', () => {
  const doc = cleanHtml(fixture('onlinebooks-book.html'), 'onlinebooks');
  assert.strictEqual(doc.title, 'The A & P Everyday Cook and Recipes Book');
  assert.strictEqual(doc.fields.author, 'Neil, Edna');
  assert.deepStrictEqual(doc.fields.subjects, ['Cooking, American']);
  assert.ok(!allText(doc).includes('Suggest a new listing'), 'menu removed');
});

test('validation accepts a good document and rejects a bad one with a reason', () => {
  const good = {
    url: 'https://books.toscrape.com/catalogue/x/index.html',
    site: 'books',
    title: 'A book',
    blocks: [{ type: 'paragraph', text: 'hi' }],
    fields: { price: 1.5, currency: 'GBP', upc: 'abc' },
    contentHash: 'a'.repeat(64),
    crawledAt: new Date(),
  };
  assert.strictEqual(validateDocument(good).ok, true);

  const noTitle = validateDocument({ ...good, title: '' });
  assert.strictEqual(noTitle.ok, false);
  assert.match(noTitle.reason, /title/);

  const noPrice = validateDocument({ ...good, fields: { currency: 'GBP', upc: 'abc' } });
  assert.strictEqual(noPrice.ok, false);
  assert.match(noPrice.reason, /fields\.price/);
});
