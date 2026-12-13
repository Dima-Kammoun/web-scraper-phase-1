// Tests for mixing the word-search and meaning-search lists (reciprocal rank fusion).
// No database or AI needed: we only test the mixing rule.
const test = require('node:test');
const assert = require('node:assert');
const { fuse, RRF_K } = require('../src/hybridSearch');

test('a piece found by both searches beats pieces found by only one', () => {
  const keyword = [{ chunkId: 1, score: 0.9 }, { chunkId: 2, score: 0.5 }];
  const vector = [{ chunkId: 3, score: 0.8 }, { chunkId: 2, score: 0.7 }];
  const result = fuse(keyword, vector);
  assert.strictEqual(result[0].chunkId, 2); // 2nd in both lists -> wins
  assert.deepStrictEqual(result.map((r) => r.chunkId).sort(), [1, 2, 3]);
});

test('the score is the sum of 1 / (60 + place)', () => {
  const result = fuse([{ chunkId: 7, score: 1 }], [{ chunkId: 9, score: 1 }, { chunkId: 7, score: 1 }]);
  const seven = result.find((r) => r.chunkId === 7);
  assert.strictEqual(RRF_K, 60);
  assert.ok(Math.abs(seven.rrfScore - (1 / 61 + 1 / 62)) < 1e-12);
  assert.strictEqual(seven.keywordRank, 1);
  assert.strictEqual(seven.vectorRank, 2);
  const nine = result.find((r) => r.chunkId === 9);
  assert.strictEqual(nine.keywordRank, undefined); // not found by word search
});

test('empty lists give an empty result', () => {
  assert.deepStrictEqual(fuse([], []), []);
});
