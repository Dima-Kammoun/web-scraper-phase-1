// Tests for the answer checks in src/ask.js (no database or AI needed).
const test = require('node:test');
const assert = require('node:assert');
const { cleanCitations, finishAnswer, buildPrompt, isRefusal, NO_ANSWER } = require('../src/ask');

const source = (n, site, title, text) => ({
  n,
  site,
  title,
  url: `https://example.org/${n}`,
  headingPath: `${title} > Book details`,
  text: `${title} > Book details\n${text}`,
  chunkId: 100 + n,
  documentId: n,
  version: 1,
});
const sources = [
  source(1, 'standardebooks', 'The Italian', 'Author: Ann Radcliffe\nWord count: 172670'),
  source(2, 'onlinebooks', 'The Italian', 'Author: Radcliffe, Ann, 1764-1823\nSubjects: Monks -- Italy -- Fiction'),
];

test('citations to sources we never gave the AI are removed', () => {
  const { answer, used, removed } = cleanCitations('Ann Radcliffe wrote it [1][9]. It is about monks [2, 7].', 2);
  assert.strictEqual(answer, 'Ann Radcliffe wrote it [1]. It is about monks [2].');
  assert.deepStrictEqual(used, [1, 2]);
  assert.deepStrictEqual(removed, [9, 7]);
});

test('a good answer keeps its citations, with URL and a short quote from each source', () => {
  const result = finishAnswer('The Italian was written by Ann Radcliffe [1]. It is about monks in Italy [2].', sources);
  assert.strictEqual(result.refused, false);
  assert.deepStrictEqual(result.citations.map((c) => c.n), [1, 2]);
  assert.strictEqual(result.citations[1].url, 'https://example.org/2');
  assert.match(result.citations[1].snippet, /Monks/);
  // Both sites are cited: a multi-source answer.
  assert.deepStrictEqual(result.citations.map((c) => c.site), ['standardebooks', 'onlinebooks']);
});

test('each quote comes from the sentence that cites that source', () => {
  const result = finishAnswer('The Italian has 172,670 words [1]. It was written by Ann Radcliffe [2].', sources);
  assert.strictEqual(result.citations[0].snippet, 'Word count: 172670');
  assert.match(result.citations[1].snippet, /Radcliffe/);
});

test('"I don\'t know" from the AI gives our standard refusal', () => {
  const result = finishAnswer("I don't know.", sources);
  assert.strictEqual(result.refused, true);
  assert.strictEqual(result.answer, NO_ANSWER);
  assert.deepStrictEqual(result.citations, []);
});

test('an answer without any valid citation is not trusted', () => {
  const result = finishAnswer('The Italian costs 12 dollars [5].', sources);
  assert.strictEqual(result.refused, true);
  assert.strictEqual(result.unsupported, true);
  assert.deepStrictEqual(result.removedCitations, [5]);
});

test('the prompt numbers the sources and names their website', () => {
  const prompt = buildPrompt('Who wrote The Italian?', sources);
  assert.match(prompt, /\[1\] \(website: Standard Ebooks; book: The Italian\)/);
  assert.match(prompt, /\[2\] \(website: The Online Books Page; book: The Italian\)/);
  assert.match(prompt, /Question: Who wrote The Italian\?/);
  assert.ok(isRefusal("I don't know"));
  assert.ok(isRefusal('The sources do not contain the price.'));
  assert.ok(!isRefusal('Ann Radcliffe [1]'));
  // A real answer that ends with doubt is still an answer.
  assert.ok(!isRefusal("It costs 5.99 [1]. I don't know which edition this is."));
});
