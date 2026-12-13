// Track 2, part 2: the AI reads facts that are hidden inside sentences (not in a fixed spot).
// Only Standard Ebooks descriptions are read, for 2 facts: WHERE and WHEN the story happens.
//   "A Regency-era novel of manners..." -> { place: null, period: "Regency-era" }
// The AI answers in JSON mode. Its answer is checked in 2 ways before anything is saved:
//   1. shape: Zod (a checker) rejects anything that is not {"place": text|null, "period": text|null}
//   2. proof: each value must really be written in the description, so the AI cannot invent it
// Rejected answers are written to logs/llm-rejected.jsonl (one line each) and are never saved.
const fs = require('fs');
const path = require('path');
const { z } = require('zod');
const { simplify } = require('./normalize');

const PROMPT = fs.readFileSync(path.join(__dirname, '..', 'prompts', 'extract.txt'), 'utf8');
const LOG_FILE = path.join(__dirname, '..', 'logs', 'llm-rejected.jsonl');

const value = z.string().trim().min(2).max(80).nullable();
const AnswerSchema = z.object({ place: value, period: value }).strict();

const buildPrompt = (description) => PROMPT.replace('{{description}}', description);

// Writes one rejected answer to the log file (and the worker screen).
function logRejected(entry) {
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  fs.appendFileSync(LOG_FILE, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
}

// Checks the AI's raw text. Returns { facts: [{kind, name}], rejected: [reasons] }. Never throws.
function checkAnswer(raw, description) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return { facts: [], rejected: ['not valid JSON'] };
  }
  // Small models sometimes write "null" or "unknown" as text: treat those as "not said".
  if (data && typeof data === 'object') {
    for (const k of ['place', 'period']) {
      if (typeof data[k] === 'string' && /^(null|none|unknown|n\/a|not (specified|mentioned))$/i.test(data[k].trim())) data[k] = null;
    }
  }
  const parsed = AnswerSchema.safeParse(data);
  if (!parsed.success) {
    return { facts: [], rejected: [`wrong shape: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'answer'} ${i.message}`).join('; ')}`] };
  }
  const facts = [];
  const rejected = [];
  const text = ` ${simplify(description)} `;
  for (const kind of ['place', 'period']) {
    const name = parsed.data[kind];
    if (!name) continue;
    // "Victorian-era" counts when the text says "Victorian": the words era/period/times are ignored.
    const core = simplify(name).replace(/^the /, '').replace(/ (era|period|times)$/, '');
    if (core && text.includes(` ${core} `)) facts.push({ kind, name, nameKey: simplify(name) });
    else rejected.push(`${kind} "${name}" is not written in the description`);
  }
  return { facts, rejected };
}

module.exports = { buildPrompt, checkAnswer, logRejected, AnswerSchema, LOG_FILE };
