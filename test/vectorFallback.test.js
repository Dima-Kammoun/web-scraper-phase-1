// The meaning search without Qdrant (src/vectorStore.js): closest vectors first, and "Qdrant is down" detection.
const test = require('node:test');
const assert = require('node:assert');
const { rankByCosine, qdrantIsDown } = require('../src/vectorStore');

const unit = (v) => {
  const len = Math.hypot(...v);
  return Float32Array.from(v, (x) => x / len);
};

test('without Qdrant, the piece closest in meaning comes first', () => {
  const items = [
    { chunkId: 1, vector: unit([0, 1, 0]) }, // other direction
    { chunkId: 2, vector: unit([1, 0.1, 0]) }, // almost the same direction
    { chunkId: 3, vector: unit([1, 1, 0]) }, // halfway
  ];
  const hits = rankByCosine([2, 0, 0], items, 2); // length does not matter, only direction
  assert.deepStrictEqual(hits.map((h) => h.chunkId), [2, 3]);
  assert.ok(hits[0].score > 0.99 && hits[0].score <= 1.0001);
});

test('a refused connection counts as "Qdrant is down", other errors do not', () => {
  assert.strictEqual(qdrantIsDown(new TypeError('fetch failed')), true);
  assert.strictEqual(qdrantIsDown(Object.assign(new Error('x'), { cause: { code: 'ECONNREFUSED' } })), true);
  assert.strictEqual(qdrantIsDown(new Error('Bad request: wrong vector size')), false);
});
