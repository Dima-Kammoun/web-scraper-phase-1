// Saves the pieces (chunks) of one document in the `chunks` table.
// Used by scripts/chunk-all.js now, and by the worker later (when a page gets a new version).
const { chunkDocument } = require('./chunker');

const MODES = ['section', 'merged'];

// Cuts the CURRENT version of a document into pieces and saves them.
// Pieces of older versions are switched off (active = false), so they are never used again.
// Safe to run twice: pieces that already exist are not saved again.
// Returns the pieces of the current version: [{ id, content_hash, mode }, ...]
async function saveChunks(db, documentId) {
  const {
    rows: [doc],
  } = await db.query(`SELECT id, site, url, title, blocks, fields, version, removed FROM documents WHERE id = $1`, [
    documentId,
  ]);
  if (!doc) throw new Error(`No document with id ${documentId}`);

  // A page that disappeared from its website: switch off all its pieces.
  if (doc.removed) {
    await db.query(`UPDATE chunks SET active = false WHERE document_id = $1`, [doc.id]);
    return [];
  }

  // Older versions: switched off, kept for history.
  await db.query(`UPDATE chunks SET active = false WHERE document_id = $1 AND version <> $2 AND active`, [
    doc.id,
    doc.version,
  ]);

  for (const mode of MODES) {
    for (const c of chunkDocument(doc, mode)) {
      await db.query(
        `INSERT INTO chunks (document_id, version, site, url, mode, chunk_index, heading_path, text, content_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (document_id, version, mode, chunk_index) DO NOTHING`,
        [doc.id, doc.version, doc.site, doc.url, mode, c.index, c.headingPath, c.text, c.contentHash]
      );
    }
  }

  const { rows } = await db.query(
    `SELECT id, content_hash, mode FROM chunks WHERE document_id = $1 AND version = $2 ORDER BY mode, chunk_index`,
    [doc.id, doc.version]
  );
  return rows;
}

module.exports = { saveChunks, MODES };
