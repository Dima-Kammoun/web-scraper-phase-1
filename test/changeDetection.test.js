// Tests for change detection: when does a re-crawl create a new version?
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { cleanHtml, contentHash } = require('../src/cleaner');
const { decideChange } = require('../src/storage');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const hashOf = (html, site) => contentHash(cleanHtml(html, site));

test('same page twice -> same hash', () => {
  const html = fixture('books-book.html');
  assert.strictEqual(hashOf(html, 'books'), hashOf(html, 'books'));
});

test('a changed price -> different hash', () => {
  const html = fixture('books-book.html');
  const changed = html.replaceAll('£51.77', '£45.00');
  assert.notStrictEqual(hashOf(html, 'books'), hashOf(changed, 'books'));
});

test('changes in junk only (donation counter, scripts, spacing) -> same hash', () => {
  const html = fixture('standardebooks-book.html');
  const changed = html
    .replace('40/75', '41/75') // the donation box counter went up
    .replace('</body>', '<script>var tracking = 123;</script></body>')
    .replace('<h1 property="schema:name">', '<h1   property="schema:name">\n');
  assert.strictEqual(hashOf(html, 'standardebooks'), hashOf(changed, 'standardebooks'));
});

test('decideChange: new, unchanged or changed', () => {
  assert.strictEqual(decideChange(undefined, 'abc'), 'new');
  assert.strictEqual(decideChange({ content_hash: 'abc' }, 'abc'), 'unchanged');
  assert.strictEqual(decideChange({ content_hash: 'abc' }, 'xyz'), 'changed');
});
