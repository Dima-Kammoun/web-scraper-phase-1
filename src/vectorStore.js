// The ONE place that talks to Qdrant, our vector database (finds pieces with a similar meaning).
// Qdrant stores only the fingerprint (vector) of each piece plus a small label ("payload"):
//   { chunk_id, document_id, version, site, url, mode, active }
// The piece's text and everything else stay in PostgreSQL (the `chunks` table).
//
// No Qdrant? The project still works: every fingerprint is also saved in PostgreSQL (embedding_cache),
// so meaning search then compares the question with those copies itself (searchInPostgres below).
const { QdrantClient } = require('@qdrant/js-client-rest');
const config = require('./config');
const pool = require('./db');

const client = new QdrantClient({ url: config.qdrantUrl, checkCompatibility: false });
const COLLECTION = config.qdrantCollection; // a "collection" = a table in Qdrant
let ready = false;

// Creates the collection the first time (768 numbers per fingerprint, compared by angle = "Cosine").
async function ensureCollection() {
  if (ready) return;
  const { exists } = await client.collectionExists(COLLECTION);
  if (!exists) {
    await client.createCollection(COLLECTION, { vectors: { size: config.embedDimensions, distance: 'Cosine' } });
    // Indexes on the labels we filter by, so "only site X" or "only active" stays fast.
    for (const [field, schema] of [['site', 'keyword'], ['mode', 'keyword'], ['active', 'bool'], ['document_id', 'integer']]) {
      await client.createPayloadIndex(COLLECTION, { field_name: field, field_schema: schema, wait: true });
    }
  }
  ready = true;
}

// Saves (or replaces) the fingerprint of one piece. The Qdrant point id = the chunk id.
async function saveVector(chunk, vector) {
  await ensureCollection();
  await client.upsert(COLLECTION, {
    wait: true,
    points: [
      {
        id: chunk.id,
        vector,
        payload: {
          chunk_id: chunk.id,
          document_id: chunk.document_id,
          version: chunk.version,
          site: chunk.site,
          url: chunk.url,
          mode: chunk.mode,
          active: chunk.active,
        },
      },
    ],
  });
}

// Finds the pieces whose meaning is closest to `vector`. Only active pieces of one chunking mode,
// and optionally of one site. Returns [{ chunkId, score }] best first (score 1 = same meaning).
async function searchVectors(vector, { mode = 'section', site, limit = 20 } = {}) {
  try {
    const hits = await searchInQdrant(vector, { mode, site, limit });
    // An empty Qdrant (e.g. just after a dump restore, before "npm run embed-all") finds nothing:
    // use the PostgreSQL copies then too.
    if (hits.length || (await countVectors()) > 0) return hits;
  } catch (err) {
    if (!qdrantIsDown(err)) throw err;
  }
  if (!warned) {
    console.log('Qdrant is not running (or empty): meaning search uses the fingerprints saved in PostgreSQL.');
    warned = true;
  }
  return searchInPostgres(vector, { mode, site, limit });
}
let warned = false;

// True when Qdrant cannot be reached at all (not started, wrong address).
function qdrantIsDown(err) {
  const code = err && err.cause && err.cause.code;
  return /fetch failed/i.test(String(err && err.message)) || ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT'].includes(code);
}

// The same search without Qdrant: compare the question with every active piece's fingerprint
// from embedding_cache. Exact (checks every piece), and fast enough for a few thousand pieces.
// A fingerprint never changes for the same text (content_hash), so each is loaded from the database once.
const loaded = new Map(); // content_hash -> Float32Array (length 1)
async function searchInPostgres(vector, { mode = 'section', site, limit = 20 } = {}) {
  const { rows: pieces } = await pool.query(
    `SELECT id, content_hash FROM chunks WHERE active AND mode = $1 AND ($2::text IS NULL OR site = $2)`,
    [mode, site || null]
  );
  const missing = [...new Set(pieces.map((p) => p.content_hash))].filter((h) => !loaded.has(h));
  if (missing.length) {
    const { rows } = await pool.query(
      `SELECT content_hash, vector FROM embedding_cache WHERE model = $1 AND content_hash = ANY($2)`,
      [config.embedModel, missing]
    );
    for (const r of rows) loaded.set(r.content_hash, unit(r.vector));
  }
  const items = pieces.filter((p) => loaded.has(p.content_hash)).map((p) => ({ chunkId: p.id, vector: loaded.get(p.content_hash) }));
  return rankByCosine(vector, items, limit);
}

// Makes a vector length 1, so comparing two of them is a plain multiply-and-add (cosine similarity).
function unit(v) {
  const out = Float32Array.from(v, Number);
  const len = Math.hypot(...out) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= len;
  return out;
}

// Returns the `limit` items closest in meaning to `query`: [{ chunkId, score }], best first (1 = same meaning).
function rankByCosine(query, items, limit) {
  const q = unit(query);
  return items
    .map(({ chunkId, vector }) => {
      let score = 0;
      for (let i = 0; i < q.length; i++) score += q[i] * vector[i];
      return { chunkId, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

async function searchInQdrant(vector, { mode, site, limit }) {
  await ensureCollection();
  const must = [
    { key: 'active', match: { value: true } },
    { key: 'mode', match: { value: mode } },
  ];
  if (site) must.push({ key: 'site', match: { value: site } });
  const result = await client.query(COLLECTION, { query: vector, limit, filter: { must }, with_payload: true });
  return result.points.map((p) => ({ chunkId: Number(p.id), score: p.score, payload: p.payload }));
}

// When a page gets a new version, its old pieces are switched off here too,
// so they are never found again by the meaning search.
// currentVersion = null switches off ALL its pieces (the page was removed from the website).
// Without Qdrant there is nothing to switch off: PostgreSQL (chunks.active) already did it.
async function deactivateDocument(documentId, currentVersion) {
  try {
    await ensureCollection();
    const filter = { must: [{ key: 'document_id', match: { value: documentId } }] };
    if (currentVersion !== null) filter.must_not = [{ key: 'version', match: { value: currentVersion } }];
    await client.setPayload(COLLECTION, { wait: true, payload: { active: false }, filter });
  } catch (err) {
    if (!qdrantIsDown(err)) throw err;
  }
}

// Deletes the whole collection (used by "npm run chunk-all -- --rebuild"). No Qdrant: nothing to delete.
async function deleteCollection() {
  ready = false;
  try {
    const { exists } = await client.collectionExists(COLLECTION);
    if (exists) await client.deleteCollection(COLLECTION);
  } catch (err) {
    if (!qdrantIsDown(err)) throw err;
  }
}

// Switches off these pieces in Qdrant. Used by "npm run embed-all" to catch up on pages that
// changed while Qdrant was not running (PostgreSQL switched them off, Qdrant could not).
async function deactivateChunks(chunkIds) {
  if (!chunkIds.length) return;
  await ensureCollection();
  // A filter, not a plain id list: Qdrant answers "Not Found" for a listed id it does not have
  // (e.g. old pieces from a restored dump), but a filter just skips it.
  await client.setPayload(COLLECTION, { wait: true, payload: { active: false }, filter: { must: [{ has_id: chunkIds }] } });
}

// How many fingerprints are stored (for checks and the report).
async function countVectors() {
  await ensureCollection();
  const { count } = await client.count(COLLECTION, { exact: true });
  return count;
}

module.exports = {
  ensureCollection,
  saveVector,
  searchVectors,
  searchInPostgres,
  rankByCosine,
  qdrantIsDown,
  deactivateDocument,
  deactivateChunks,
  deleteCollection,
  countVectors,
};
