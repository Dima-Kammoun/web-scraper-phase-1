// Tests for finding the links on a page.
const test = require('node:test');
const assert = require('node:assert');
const { extractLinks } = require('../src/links');

const PAGE = 'https://books.toscrape.com/catalogue/tipping-the-velvet_999/index.html';

test('finds links with their text and full addresses', () => {
  const links = extractLinks('<a href="../../index.html">Home</a> <a href="poetry_23/index.html"> Poetry\n </a>', PAGE);
  assert.deepStrictEqual(links, [
    { url: 'https://books.toscrape.com/index.html', text: 'Home' },
    { url: 'https://books.toscrape.com/catalogue/tipping-the-velvet_999/poetry_23/index.html', text: 'Poetry' },
  ]);
});

test('a picture-only link uses the picture description as its text', () => {
  const links = extractLinks('<a href="../a-light-in-the-attic_1000/index.html"><img src="x.jpg" alt="A Light in the Attic"></a>', PAGE);
  assert.deepStrictEqual(links, [{ url: 'https://books.toscrape.com/catalogue/a-light-in-the-attic_1000/index.html', text: 'A Light in the Attic' }]);
});

test('skips non-web links and duplicates', () => {
  const links = extractLinks('<a href="mailto:x@y.z">Mail</a><a href="javascript:void(0)">JS</a><a href="/a">A</a><a href="/a">A</a>', PAGE);
  assert.deepStrictEqual(links, [{ url: 'https://books.toscrape.com/a', text: 'A' }]);
});
