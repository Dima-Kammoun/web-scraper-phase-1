// Answers a question from our pages only, with numbered citations.
//   1. find the best pieces (hybrid search), at most 2 per page so other pages/sites get a place
//   2. number them [1], [2], ... and put them in the prompt (prompts/answer.txt)
//   3. the WORKER asks the AI (job "answer-question"); the API only waits for the result
//   4. check the answer: citations to pieces we did not give are removed;
//      an answer without any valid citation is not trusted -> "I don't know"
const fs = require('fs');
const path = require('path');
const { hybridSearch } = require('./hybridSearch');
const { runJobAndWait } = require('./queue');

const PROMPT_TEMPLATE = fs.readFileSync(path.join(__dirname, '..', 'prompts', 'answer.txt'), 'utf8');
const SITE_LABELS = { standardebooks: 'Standard Ebooks', onlinebooks: 'The Online Books Page', books: 'Books to Scrape', demo: 'Demo site' };
const NO_ANSWER = "I don't know: the sources I found do not contain the answer.";

const MAX_SOURCES = 8; // pieces given to the AI
const MAX_PER_PAGE = 2; // so one page cannot fill all the places

// Step 1: the best pieces, at most MAX_PER_PAGE per page.
async function retrieve(question, { site, mode = 'section' } = {}) {
  const results = await hybridSearch(question, { site, mode, limit: 40, candidates: 40 });
  const perPage = new Map();
  const picked = [];
  for (const r of results) {
    const count = perPage.get(r.documentId) || 0;
    if (count >= MAX_PER_PAGE) continue;
    perPage.set(r.documentId, count + 1);
    picked.push(r);
    if (picked.length === MAX_SOURCES) break;
  }
  return picked.map((r, i) => ({ ...r, n: i + 1 })); // n = its number in the prompt
}

// Step 2: the prompt, with each source numbered and labelled with its site and book.
function buildPrompt(question, sources) {
  const text = sources
    .map((s) => `[${s.n}] (website: ${SITE_LABELS[s.site] || s.site}; book: ${s.title})\n${s.text}`)
    .join('\n\n');
  return PROMPT_TEMPLATE.replace('{{sources}}', text).replace('{{question}}', question);
}

// "[1, 3]" or "[1][3]" -> the list of numbers [1, 3].
function citedNumbers(answer) {
  const numbers = [];
  for (const m of answer.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)) {
    for (const n of m[1].split(',')) numbers.push(Number(n));
  }
  return numbers;
}

// The AI refuses when its answer STARTS with "I don't know" (or "The sources do not contain...").
// "I don't know" later in a real answer ("…costs 5.99 [1]. I don't know which edition…")
// is not a refusal: the cited part is kept.
function isRefusal(answer) {
  return /^\W*(i\s*do\s*n[o']?t\s*know|(the\s+)?sources?\s+do(es)?\s+not\s+contain|there\s+is\s+no\s+information)/i.test(answer.trim());
}

// Step 4: removes citations to pieces we did not give the AI ([9] when there are 8 sources),
// and writes "[1, 3]" as "[1][3]". Returns the cleaned answer and the valid numbers used.
function cleanCitations(answer, sourceCount) {
  const removed = [];
  const cleaned = answer.replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (_, list) => {
    const valid = list
      .split(',')
      .map(Number)
      .filter((n) => {
        const ok = n >= 1 && n <= sourceCount;
        if (!ok) removed.push(n);
        return ok;
      });
    return valid.map((n) => `[${n}]`).join('');
  });
  const used = [...new Set(citedNumbers(cleaned))].sort((a, b) => a - b);
  return { answer: cleaned.replace(/[ \t]+([.,;])/g, '$1').trim(), used, removed };
}

// Words of a text, lower case; numbers without commas ("121,970" -> "121970").
const wordsOf = (text) => text.toLowerCase().replace(/(\d),(\d)/g, '$1$2').match(/[a-z0-9]{4,}/g) || [];

// A short quote from source [n]: its sentence (or line) sharing the most words with
// the answer sentences that cite [n].
function snippetFor(source, answer) {
  const citing = answer.split(/(?<=[.!?])\s+/).filter((s) => s.includes(`[${source.n}]`));
  const words = new Set(wordsOf(citing.join(' ') || answer));
  const body = source.text.slice(source.text.indexOf('\n') + 1);
  const parts = body.split(/\n|(?<=[.!?])\s+/).filter((p) => p.trim().length > 3);
  let best = parts[0] || body;
  let bestScore = -1;
  for (const p of parts) {
    const score = wordsOf(p).filter((w) => words.has(w)).length;
    if (score > bestScore) [best, bestScore] = [p, score];
  }
  return best.length > 200 ? `${best.slice(0, 200)}…` : best.trim();
}

// Turns the AI's raw text into the final answer + citations.
function finishAnswer(raw, sources) {
  const { answer, used, removed } = cleanCitations(raw, sources.length);
  if (isRefusal(answer) || used.length === 0) {
    // "I don't know", or an answer with no valid source: we do not trust it.
    return { answer: NO_ANSWER, refused: true, citations: [], removedCitations: removed, unsupported: !isRefusal(answer) };
  }
  const citations = used.map((n) => {
    const s = sources[n - 1];
    return {
      n,
      url: s.url,
      site: s.site,
      title: s.title,
      headingPath: s.headingPath,
      snippet: snippetFor(s, answer),
      chunkId: s.chunkId,
      documentId: s.documentId,
      version: s.version,
    };
  });
  return { answer, refused: false, citations, removedCitations: removed, unsupported: false };
}

// The main function, used by POST /ask and scripts/ask.js.
async function ask(question, { site, mode = 'section' } = {}) {
  const sources = await retrieve(question, { site, mode });
  if (sources.length === 0) {
    return { question, answer: NO_ANSWER, refused: true, citations: [], sources: [] };
  }
  const { answer: raw } = await runJobAndWait('answer-question', { prompt: buildPrompt(question, sources) }, { timeoutMs: 300000 });
  const result = finishAnswer(raw, sources);
  return {
    question,
    ...result,
    rawAnswer: raw, // what the AI wrote before our checks (useful to explain failures)
    // Everything that was retrieved, in order (used by the evaluation for Recall@5).
    sources: sources.map(({ n, chunkId, url, site: s, title, headingPath, rrfScore }) => ({ n, chunkId, url, site: s, title, headingPath, rrfScore })),
  };
}

module.exports = { ask, retrieve, buildPrompt, cleanCitations, finishAnswer, isRefusal, NO_ANSWER };
