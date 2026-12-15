// Hybrid search: asks two "detectives" and mixes their answers into one list.
//   1. Word search   (Phase 1 technology: PostgreSQL full-text search on each piece)
//   2. Meaning search (Qdrant: pieces whose fingerprint is closest to the question's)
// Mixing rule = Reciprocal Rank Fusion (RRF): each list gives a piece 1 / (60 + its place).
// 1st place = 1/61, 2nd = 1/62, ... A piece found by BOTH detectives collects points twice
// and rises to the top. 60 is the usual value: it stops one list's 1st place from winning alone.
const pool = require('./db');
const { runJobAndWait } = require('./queue');
const { searchVectors } = require('./vectorStore');

const RRF_K = 60;

// Word search on the pieces. A piece matches if it contains ANY of the question's words
// (an "OR" search); pieces with more and rarer matching words rank higher.
async function keywordSearch(q, { site, mode, limit }) {
  const { rows } = await pool.query(
    `WITH query AS (
       SELECT to_tsquery('english', replace(plainto_tsquery('english', $1)::text, '&', '|')) AS q
     )
     SELECT c.id, ts_rank(c.search_vector, query.q) AS score
     FROM chunks c, query
     WHERE c.active AND c.mode = $2 AND ($3::text IS NULL OR c.site = $3)
       AND query.q::text <> '' AND c.search_vector @@ query.q
     ORDER BY score DESC, c.id
     LIMIT $4`,
    [q, mode, site || null, limit]
  );
  return rows.map((r) => ({ chunkId: r.id, score: Number(r.score) }));
}

// Meaning search: the WORKER makes the question's fingerprint (AI work never runs in the API),
// then Qdrant finds the closest pieces.
async function vectorSearch(q, { site, mode, limit }) {
  const { vector } = await runJobAndWait('embed-query', { text: q });
  return searchVectors(vector, { site, mode, limit }); // uses PostgreSQL's copies if Qdrant is not running
}

// Mixes the two lists with RRF. Each list: [{ chunkId, score }] best first.
// Returns [{ chunkId, rrfScore, keywordRank, keywordScore, vectorRank, vectorScore }] best first.
function fuse(keyword, vector) {
  const merged = new Map();
  const add = (list, key) =>
    list.forEach((hit, i) => {
      const item = merged.get(hit.chunkId) || { chunkId: hit.chunkId, rrfScore: 0 };
      item[`${key}Rank`] = i + 1; // place in this detective's list (1 = best)
      item[`${key}Score`] = hit.score;
      item.rrfScore += 1 / (RRF_K + i + 1);
      merged.set(hit.chunkId, item);
    });
  add(keyword, 'keyword');
  add(vector, 'vector');
  return [...merged.values()].sort((a, b) => b.rrfScore - a.rrfScore);
}

// The main function. Returns the best `limit` pieces with all their scores.
//   mode       -> which chunking setting to search ('section' or 'merged')
//   candidates -> how many results we take from EACH detective before mixing
async function hybridSearch(q, { site, mode = 'section', limit = 10, candidates = 30 } = {}) {
  const [keyword, vector] = await Promise.all([
    keywordSearch(q, { site, mode, limit: candidates }),
    vectorSearch(q, { site, mode, limit: candidates }),
  ]);

  const best = fuse(keyword, vector).slice(0, limit);
  if (best.length === 0) return [];

  // Fetch the pieces' text, book title and web address from PostgreSQL.
  const { rows } = await pool.query(
    `SELECT c.id, c.document_id, c.version, c.site, c.url, c.heading_path, c.text, d.title
     FROM chunks c JOIN documents d ON d.id = c.document_id
     WHERE c.id = ANY($1) AND c.active`, // safety net: a switched-off piece is never shown
    [best.map((b) => b.chunkId)]
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return best
    .filter((b) => byId.has(b.chunkId))
    .map((b, i) => {
      const c = byId.get(b.chunkId);
      const body = c.text.slice(c.text.indexOf('\n') + 1); // the text without its heading line
      return {
        rank: i + 1,
        chunkId: c.id,
        documentId: c.document_id,
        version: c.version,
        site: c.site,
        title: c.title,
        url: c.url,
        headingPath: c.heading_path,
        snippet: body.length > 240 ? `${body.slice(0, 240)}…` : body,
        text: c.text,
        rrfScore: Number(b.rrfScore.toFixed(5)),
        keywordRank: b.keywordRank || null,
        keywordScore: b.keywordScore ?? null,
        vectorRank: b.vectorRank || null,
        vectorScore: b.vectorScore ?? null,
      };
    });
}

module.exports = { hybridSearch, keywordSearch, fuse, RRF_K };
