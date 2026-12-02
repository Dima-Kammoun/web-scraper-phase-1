// Saving cleaned documents, with versions.
//
// Think of a document as a notebook page with a fingerprint (the content hash):
//   - first time we see the page         -> save it as version 1            ('new')
//   - same fingerprint as last time      -> do nothing                      ('unchanged')
//   - different fingerprint              -> save version 2, keep version 1  ('changed')

// The decision on its own, so it can be tested without a database.
function decideChange(existing, newHash) {
  if (!existing) return 'new';
  if (existing.content_hash === newHash) return 'unchanged';
  return 'changed';
}

// `db` is a client inside the crawler's transaction: all of this is saved, or none of it.
// Safe to run twice: the second time the hash is the same, so nothing new is written.
async function saveDocument(db, pageId, doc) {
  const {
    rows: [existing],
  } = await db.query(
    `SELECT id, version, content_hash FROM documents WHERE page_id = $1 FOR UPDATE`,
    [pageId]
  );
  const change = decideChange(existing, doc.contentHash);

  if (change === 'unchanged') {
    // Same content. Only note that we saw it again (and that it is not removed).
    await db.query(`UPDATE documents SET removed = false WHERE id = $1`, [existing.id]);
    return { change, documentId: existing.id, version: existing.version };
  }

  const version = existing ? existing.version + 1 : 1;
  const values = [pageId, doc.url, doc.site, doc.title, JSON.stringify(doc.blocks), JSON.stringify(doc.fields),
    doc.bodyText, doc.contentHash, version, doc.crawledAt];

  // The latest version lives in `documents` (one row per page: upsert on page_id).
  const {
    rows: [{ id: documentId }],
  } = await db.query(
    `INSERT INTO documents (page_id, url, site, title, blocks, fields, body_text, content_hash, version, crawled_at, removed)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, false)
     ON CONFLICT (page_id) DO UPDATE SET
       url = EXCLUDED.url, site = EXCLUDED.site, title = EXCLUDED.title, blocks = EXCLUDED.blocks,
       fields = EXCLUDED.fields, body_text = EXCLUDED.body_text, content_hash = EXCLUDED.content_hash,
       version = EXCLUDED.version, crawled_at = EXCLUDED.crawled_at, removed = false
     RETURNING id`,
    values
  );

  // Every version is also copied into `document_versions`, and never deleted.
  await db.query(
    `INSERT INTO document_versions (document_id, version, title, blocks, fields, content_hash, crawled_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (document_id, version) DO NOTHING`,
    [documentId, version, doc.title, JSON.stringify(doc.blocks), JSON.stringify(doc.fields), doc.contentHash, doc.crawledAt]
  );

  // Tables, stored as rows and columns (one row in doc_tables per HTML table).
  const tables = doc.blocks.filter((b) => b.type === 'table');
  for (const [i, t] of tables.entries()) {
    await db.query(
      `INSERT INTO doc_tables (document_id, version, table_index, headers, rows)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (document_id, version, table_index) DO NOTHING`,
      [documentId, version, i, JSON.stringify(t.headers), JSON.stringify(t.rows)]
    );
  }

  return { change, documentId, version };
}

// The page is gone (404 / 410): mark its document as removed. It is NOT deleted.
async function markRemoved(db, pageId) {
  const { rowCount } = await db.query(`UPDATE documents SET removed = true WHERE page_id = $1 AND removed = false`, [pageId]);
  return rowCount > 0;
}

module.exports = { decideChange, saveDocument, markRemoved };
