// What the worker does for each kind of job (task). Each function gets the job's data
// and returns a short sentence for the worker's screen. Throwing an error = "this try failed",
// and the queue tries again later (see src/queue.js).
const pool = require('./db');
const config = require('./config');
const { embed, chat } = require('./models');
const { saveVector } = require('./vectorStore');

// Practice job from step 2: says hello, or fails on purpose.
async function hello(data) {
  if (data.fail) throw new Error(`"${data.title}" failed on purpose (test job)`);
  return `Hello, ${data.title}!`;
}

// Makes the meaning fingerprint of one piece and stores it in Qdrant.
// The notebook (embedding_cache) is checked first: the same text is never sent to the AI twice.
async function embedChunk({ chunkId }) {
  const {
    rows: [chunk],
  } = await pool.query(`SELECT * FROM chunks WHERE id = $1`, [chunkId]);
  if (!chunk) return `piece ${chunkId} no longer exists, skipped`;
  if (!chunk.active) return `piece ${chunkId} is from an old page version, skipped`;
  if (chunk.embedded_at) return `piece ${chunkId} already done, skipped`;

  // 1. Already in the notebook? (same text, same model)
  const cached = await pool.query(`SELECT vector FROM embedding_cache WHERE content_hash = $1 AND model = $2`, [
    chunk.content_hash,
    config.embedModel,
  ]);
  let vector;
  let source;
  if (cached.rows.length) {
    vector = cached.rows[0].vector;
    source = 'from notebook';
  } else {
    // 2. No: ask the AI, then write it in the notebook.
    vector = await embed(chunk.text, 'document');
    await pool.query(
      `INSERT INTO embedding_cache (content_hash, model, vector) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [chunk.content_hash, config.embedModel, vector]
    );
    source = 'new';
  }

  // 3. Store it in Qdrant and mark the piece as done.
  await saveVector(chunk, vector);
  await pool.query(`UPDATE chunks SET embedded_at = now() WHERE id = $1`, [chunk.id]);
  return `piece ${chunk.id} (${chunk.mode}) ${chunk.heading_path.slice(0, 60)} -> ${source}`;
}

// Makes the meaning fingerprint of a user's question. The API waits for this result
// (see runJobAndWait in src/queue.js). Returns { message, vector }.
async function embedQuery({ text }) {
  const vector = await embed(text, 'query');
  return { message: `question "${text.slice(0, 60)}" -> fingerprint made`, vector };
}

// Asks the AI to write an answer from the numbered sources (the prompt is built in src/ask.js).
// The API waits for this result. Returns { message, answer }.
async function answerQuestion({ prompt }) {
  const answer = await chat(prompt);
  return { message: `answer written (${answer.length} letters)`, answer };
}

module.exports = { hello, 'embed-chunk': embedChunk, 'embed-query': embedQuery, 'answer-question': answerQuestion };
