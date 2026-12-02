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

test('cover pictures become full addresses (and are missing when the site has none)', () => {
  const books = cleanHtml(fixture('books-book.html'), 'books', 'https://books.toscrape.com/catalogue/a-light-in-the-attic_1000/index.html');
  assert.strictEqual(books.fields.cover, 'https://books.toscrape.com/media/cache/fe/72/fe72f0532301ec28892ae79a629a293c.jpg');
  const se = cleanHtml(fixture('standardebooks-book.html'), 'standardebooks', 'https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice');
  assert.match(se.fields.cover, /^https:\/\/standardebooks\.org\/images\/covers\/.+\/cover\.jpg$/);
  const obp = cleanHtml(fixture('onlinebooks-book.html'), 'onlinebooks', 'https://onlinebooks.library.upenn.edu/webbin/book/lookupid?key=olbp50812');
  assert.strictEqual(obp.fields.cover, undefined);
});

test('quotes and code get their own block types; code keeps its spaces', () => {
  const doc = cleanHtml('<main><blockquote><p>A  wise\n saying.</p></blockquote><pre>\n  line 1\n    line 2\n</pre></main>', 'demo');
  assert.deepStrictEqual(doc.blocks, [
    { type: 'quote', text: 'A wise saying.' },
    { type: 'code', text: '  line 1\n    line 2' },
  ]);
});

test('books.toscrape: the "Products you recently viewed" box is removed', () => {
  const html = fixture('books-book.html').replace(
    '</article>',
    `<div class="sub-header"><h2>Products you recently viewed</h2></div>
     <ul class="row"><li><a href="../x/index.html">Another book</a> £10.00</li></ul></article>`
  );
  const doc = cleanHtml(html, 'books');
  assert.ok(!allText(doc).includes('recently viewed'));
  assert.ok(!allText(doc).includes('Another book'));
  // and the page cleans to exactly the same content as without the box
  assert.deepStrictEqual(doc.blocks, cleanHtml(fixture('books-book.html'), 'books').blocks);
});
