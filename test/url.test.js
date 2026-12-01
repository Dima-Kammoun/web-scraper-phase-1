// Tests for URL normalization.
const test = require('node:test');
const assert = require('node:assert');
const { normalizeUrl } = require('../src/url');

test('lowercases the host name', () => {
  assert.strictEqual(
    normalizeUrl('https://BOOKS.toscrape.com/catalogue/page-2.html'),
    'https://books.toscrape.com/catalogue/page-2.html'
  );
});

test('removes the #fragment', () => {
  assert.strictEqual(
    normalizeUrl('https://books.toscrape.com/index.html#top'),
    'https://books.toscrape.com/index.html'
  );
});

test('removes default ports', () => {
  assert.strictEqual(normalizeUrl('https://librivox.org:443/'), 'https://librivox.org/');
});

test('removes tracking parameters and sorts the rest', () => {
  assert.strictEqual(
    normalizeUrl('https://standardebooks.org/ebooks?utm_source=x&page=2&per-page=12'),
    'https://standardebooks.org/ebooks?page=2&per-page=12'
  );
});

test('turns a relative link into a full address', () => {
  assert.strictEqual(
    normalizeUrl('../page-3.html', 'https://books.toscrape.com/catalogue/category/page-2.html'),
    'https://books.toscrape.com/catalogue/page-3.html'
  );
});

test('three different-looking addresses become the same one', () => {
  const a = normalizeUrl('https://BOOKS.toscrape.com/catalogue/page-2.html');
  const b = normalizeUrl('https://books.toscrape.com/catalogue/page-2.html#top');
  const c = normalizeUrl('https://books.toscrape.com:443/catalogue/page-2.html');
  assert.strictEqual(a, b);
  assert.strictEqual(b, c);
});

test('rejects links that are not web pages', () => {
  assert.strictEqual(normalizeUrl('mailto:someone@example.com'), null);
  assert.strictEqual(normalizeUrl('javascript:void(0)'), null);
});
