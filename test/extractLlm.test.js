// Tests for the checks on the AI's extraction answer (src/extractLlm.js). No AI needed.
const test = require('node:test');
const assert = require('node:assert');
const { checkAnswer, buildPrompt } = require('../src/extractLlm');

const desc = 'A Regency-era novel of manners in which five women in rural England try to adjust to their new neighbor.';

test('a good answer is kept, if each value is written in the description', () => {
  const { facts, rejected } = checkAnswer('{"place": "rural England", "period": "Regency-era"}', desc);
  assert.deepStrictEqual(facts.map((f) => [f.kind, f.name]), [['place', 'rural England'], ['period', 'Regency-era']]);
  assert.deepStrictEqual(rejected, []);
});

test('an invented value is rejected (not in the description)', () => {
  const { facts, rejected } = checkAnswer('{"place": "Hertfordshire", "period": null}', desc);
  assert.strictEqual(facts.length, 0);
  assert.match(rejected[0], /Hertfordshire/);
});

test('"Victorian-era" counts when the description says "Victorian"', () => {
  const { facts } = checkAnswer('{"place": null, "period": "Victorian-era"}', 'A young woman in a strict Victorian family.');
  assert.deepStrictEqual(facts.map((f) => f.name), ['Victorian-era']);
});

test('broken JSON or the wrong shape is rejected', () => {
  assert.deepStrictEqual(checkAnswer('place: England', desc).rejected, ['not valid JSON']);
  assert.match(checkAnswer('{"place": 5, "period": null}', desc).rejected[0], /wrong shape/);
  assert.match(checkAnswer('{"place": null, "period": null, "hero": "Elizabeth"}', desc).rejected[0], /wrong shape/);
});

test('"null" written as text means "not said"', () => {
  assert.deepStrictEqual(checkAnswer('{"place": "unknown", "period": "null"}', desc), { facts: [], rejected: [] });
});

test('the prompt contains the description', () => {
  assert.match(buildPrompt(desc), /Regency-era novel/);
});
