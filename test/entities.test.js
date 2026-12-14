// Tests for the filter checking of GET /entities/:type (src/entities.js). No database needed.
const test = require('node:test');
const assert = require('node:assert');
const { parseListQuery } = require('../src/entities');

test('good filters are converted to the right types, with default sort and page', () => {
  const p = parseListQuery('books', { q: ' pimpernel ', minPrice: '20.5', minRating: '4', multiSite: 'true', site: 'books' });
  assert.deepStrictEqual(p.filters, { q: 'pimpernel', minPrice: 20.5, minRating: 4, multiSite: true, site: 'books' });
  assert.deepStrictEqual([p.sort.name, p.sort.desc, p.page, p.pageSize], ['title', false, 1, 20]);
});

test('"-" in front of the sort means high to low', () => {
  const p = parseListQuery('authors', { sort: '-books', page: '3', pageSize: '50' });
  assert.deepStrictEqual([p.sort.name, p.sort.desc, p.page, p.pageSize], ['books', true, 3, 50]);
  assert.strictEqual(parseListQuery('subjects', {}).sort.desc, true); // subjects: most books first
});

test('bad input gives a 400 error that says what is allowed', () => {
  const bad = [
    ['books', { minRating: 'lots' }, /minRating must be a whole number/],
    ['books', { site: 'amazon' }, /Unknown site "amazon"/],
    ['books', { kind: 'colour' }, /kind must be one of/],
    ['books', { sort: 'colour' }, /Unknown sort "colour"/],
    ['books', { color: 'red' }, /Unknown filter\(s\): color/],
    ['authors', { pageSize: '500' }, /pageSize must be a whole number from 1 to 100/],
    ['books', { multiSite: 'yes' }, /multiSite must be true or false/],
  ];
  for (const [type, query, message] of bad) {
    assert.throws(() => parseListQuery(type, query), (err) => err.status === 400 && message.test(err.message), JSON.stringify(query));
  }
});

test('an unknown type is "not found" (404)', () => {
  assert.throws(() => parseListQuery('dragons', {}), (err) => err.status === 404 && /Types: books, authors, subjects/.test(err.message));
});
