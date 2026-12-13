// Runs the 30 evaluation questions against the API (POST /ask) and reports, per category:
//   Recall@5  -> did an expected source URL appear in the first 5 retrieved pieces?
//   correct   -> does the answer contain every key fact (mustInclude), without refusing?
//                For unanswerable questions: correct = it refused ("I don't know").
//   refused   -> how many answers were "I don't know"
//
//   npm start            (the API, in one window)
//   npm run worker       (the worker, in another window)
//   npm run eval -- --mode section     (or --mode merged)
//
// Results are saved in eval/results-<mode>.json (every answer, its sources and the scores).
const fs = require('fs');
const path = require('path');
const config = require('../src/config');

const API = process.env.EVAL_API_URL || `http://localhost:${config.port}`;
const CATEGORIES = ['single_fact', 'multi_source', 'multi_hop', 'listing', 'unanswerable'];

function option(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

// "121,970" and "121970" count as the same; upper/lower case does not matter.
const tidy = (text) => text.toLowerCase().replace(/(\d),(\d)/g, '$1$2');

// Correct = not refused, and EVERY key fact appears in at least one of its spellings.
function grade(question, result) {
  if (question.category === 'unanswerable') return result.refused;
  if (result.refused) return false;
  const answer = tidy(result.answer);
  return question.mustInclude.every((fact) => fact.some((spelling) => answer.includes(tidy(spelling))));
}

// Recall@5: is one of the expected URLs among the first 5 retrieved pieces?
function recallAt5(question, result) {
  if (question.sourceUrls.length === 0) return null; // unanswerable: nothing to find
  const top5 = result.sources.slice(0, 5).map((s) => s.url);
  return question.sourceUrls.some((url) => top5.includes(url));
}

async function login() {
  const username = process.env.EVAL_USERNAME || config.initialUsers[1].username;
  const password = process.env.EVAL_PASSWORD || config.initialUsers[1].password;
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) throw new Error(`Login failed (${res.status}). Is the API running (npm start)?`);
  return (await res.json()).token;
}

const percent = (part, total) => (total === 0 ? '-' : `${Math.round((100 * part) / total)}%`);

async function main() {
  const mode = option('mode', 'section');
  const only = option('only'); // e.g. --only S01 to run one question
  const { questions: all } = JSON.parse(fs.readFileSync(path.join(__dirname, 'questions.json'), 'utf8'));
  const questions = only ? all.filter((q) => q.id === only) : all;

  const token = await login().catch((err) => {
    throw new Error(err.cause ? `Cannot reach the API at ${API}. Start it with: npm start` : err.message);
  });
  console.log(`Running ${questions.length} questions against ${API}/ask (chunking mode: ${mode})\n`);

  const rows = [];
  for (const q of questions) {
    const started = Date.now();
    const res = await fetch(`${API}/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ question: q.question, mode }),
    });
    if (!res.ok) throw new Error(`${q.id}: the API answered ${res.status}: ${await res.text()}`);
    const result = await res.json();
    const row = {
      id: q.id,
      category: q.category,
      question: q.question,
      expectedAnswer: q.expectedAnswer,
      answer: result.answer,
      refused: result.refused,
      correct: grade(q, result),
      recallAt5: recallAt5(q, result),
      citedSites: [...new Set(result.citations.map((c) => c.site))],
      citations: result.citations.map((c) => ({ n: c.n, url: c.url, snippet: c.snippet })),
      top5: result.sources.slice(0, 5).map((s) => s.url),
      rawAnswer: result.rawAnswer,
      seconds: Number(((Date.now() - started) / 1000).toFixed(1)),
    };
    rows.push(row);
    const recall = row.recallAt5 === null ? '   ' : row.recallAt5 ? 'R✓ ' : 'R✗ ';
    console.log(`${q.id} ${recall}${row.correct ? '✓ correct' : '✗ wrong  '} ${row.refused ? '(refused) ' : ''}${row.answer.slice(0, 90).replace(/\n/g, ' ')}`);
  }

  // The score table, per category.
  const summary = CATEGORIES.map((category) => {
    const r = rows.filter((x) => x.category === category);
    const withRecall = r.filter((x) => x.recallAt5 !== null);
    return {
      category,
      questions: r.length,
      'Recall@5': percent(withRecall.filter((x) => x.recallAt5).length, withRecall.length),
      correct: percent(r.filter((x) => x.correct).length, r.length),
      refused: `${r.filter((x) => x.refused).length}/${r.length}`,
    };
  });
  const answerable = rows.filter((x) => x.category !== 'unanswerable');
  const unanswerable = rows.filter((x) => x.category === 'unanswerable');
  summary.push({
    category: 'ALL',
    questions: rows.length,
    'Recall@5': percent(answerable.filter((x) => x.recallAt5).length, answerable.length),
    correct: percent(rows.filter((x) => x.correct).length, rows.length),
    refused: `${rows.filter((x) => x.refused).length}/${rows.length}`,
  });

  console.log(`\nResults (mode: ${mode})`);
  console.table(summary);
  console.log(`Unanswerable questions correctly refused: ${unanswerable.filter((x) => x.refused).length}/${unanswerable.length}`);
  console.log(`Answerable questions wrongly refused: ${answerable.filter((x) => x.refused).length}/${answerable.length}`);
  console.log(`Multi-source answers citing 2+ sites: ${rows.filter((x) => x.category === 'multi_source' && x.citedSites.length >= 2).length}/${rows.filter((x) => x.category === 'multi_source').length}`);

  if (!only) {
    const file = path.join(__dirname, `results-${mode}.json`);
    fs.writeFileSync(file, JSON.stringify({ mode, ranAt: new Date().toISOString(), model: config.chatModel, summary, questions: rows }, null, 2));
    console.log(`\nSaved: ${path.relative(process.cwd(), file)}`);
  }
}

main().catch((err) => {
  console.error('Evaluation failed:', err.message);
  process.exit(1);
});
