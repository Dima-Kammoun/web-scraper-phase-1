// The ONE place that talks to Qdrant, our vector database (finds pieces with a similar meaning).
// Qdrant stores only the fingerprint (vector) of each piece plus a small label ("payload"):
//   { chunk_id, document_id, version, site, url, mode, active }
// The piece's text and everything else stay in PostgreSQL (the `chunks` table).
const { QdrantClient } = require('@qdrant/js-client-rest');
const config = require('./config');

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
async function deactivateDocument(documentId, currentVersion) {
  await ensureCollection();
  const filter = { must: [{ key: 'document_id', match: { value: documentId } }] };
  if (currentVersion !== null) filter.must_not = [{ key: 'version', match: { value: currentVersion } }];
  await client.setPayload(COLLECTION, { wait: true, payload: { active: false }, filter });
}

// Deletes the whole collection (used by "npm run chunk-all -- --rebuild").
async function deleteCollection() {
  const { exists } = await client.collectionExists(COLLECTION);
  if (exists) await client.deleteCollection(COLLECTION);
  ready = false;
}

// How many fingerprints are stored (for checks and the report).
async function countVectors() {
  await ensureCollection();
  const { count } = await client.count(COLLECTION, { exact: true });
  return count;
}

module.exports = { ensureCollection, saveVector, searchVectors, deactivateDocument, deleteCollection, countVectors };
