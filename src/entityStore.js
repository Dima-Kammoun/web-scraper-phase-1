// Track 2, part 3: saves the facts of ONE page into the 5 tables (see db/migrations/001_track2_tables.sql).
//   saveFacts(documentId)            -> fixed-spot facts (src/extract.js)
//   saveLlmFacts(documentId, version, facts) -> AI facts (src/extractLlm.js)
//
// Merging: a book or author that already exists (same key) is reused, never added twice:
//   "Austen, Jane, 1775-1817" (Online Books) and "Jane Austen" (Standard Ebooks) -> 1 author row.
// Updates: before saving, this page's rows from OLDER versions are deleted. Then any book or author
// that no page supports any more is deleted too. So facts only an old page version said disappear.
const pool = require('./db');
const { extractFacts } = require('./extract');

// Deletes books with no page left, and authors with no book left.
async function removeOrphans(db) {
  const books = await db.query(`DELETE FROM book b WHERE NOT EXISTS (SELECT 1 FROM book_source s WHERE s.book_id = b.id)`);
  const authors = await db.query(`DELETE FROM author a WHERE NOT EXISTS (SELECT 1 FROM book_author ba WHERE ba.author_id = a.id)`);
  return { books: books.rowCount, authors: authors.rowCount };
}

async function inTransaction(fn) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await fn(db);
    await db.query('COMMIT');
    return result;
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  } finally {
    db.release();
  }
}

// Returns { title, version, removed, facts, needsLlm, removedOld } for the worker's message.
async function saveFacts(documentId) {
  return inTransaction(async (db) => {
    const {
      rows: [doc],
    } = await db.query(`SELECT id, site, url, title, fields, version, removed FROM documents WHERE id = $1`, [documentId]);
    if (!doc) return { skipped: 'page not found' };

    // 1. Forget what this page said before. AI facts of the SAME version are kept (no need to ask again).
    const keepLlm = `NOT (method = 'llm' AND version = $2)`;
    let removedOld = 0;
    for (const table of ['book_subject', 'book_author', 'book_source']) {
      const r = await db.query(`DELETE FROM ${table} WHERE document_id = $1 AND ${keepLlm}`, [doc.id, doc.version]);
      removedOld += r.rowCount;
    }

    const facts = doc.removed ? null : extractFacts(doc);
    if (!facts) {
      const orphans = await removeOrphans(db);
      return { title: doc.title, version: doc.version, removed: doc.removed, skipped: doc.removed ? 'page removed' : 'no rules for this site', removedOld, orphans };
    }

    const prov = [doc.id, doc.version, doc.url]; // provenance: page, version, address

    // 2. The book: reused if the same title + author surname already exists.
    const {
      rows: [book],
    } = await db.query(
      `INSERT INTO book (title, title_key, author_key) VALUES ($1, $2, $3)
       ON CONFLICT (title_key, author_key) DO UPDATE SET title = book.title
       RETURNING id`,
      [facts.book.title, facts.book.titleKey, facts.book.authorKey]
    );

    // 3. This page as a source of the book, with its typed facts.
    const s = facts.source;
    await db.query(
      `INSERT INTO book_source (book_id, document_id, version, source_url, site, title_on_page, word_count, reading_ease,
                                call_number, price, currency, in_stock, rating, upc, supporting_text, method)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'selector')
       ON CONFLICT (document_id) DO UPDATE SET book_id = EXCLUDED.book_id, version = EXCLUDED.version`,
      [book.id, ...prov, doc.site, doc.title, s.wordCount, s.readingEase, s.callNumber, s.price, s.currency, s.inStock, s.rating, s.upc, s.supportingText]
    );

    // 4. Authors: reused if the same name key exists; missing birth/death years are filled in.
    for (const a of facts.authors) {
      const {
        rows: [author],
      } = await db.query(
        `INSERT INTO author (name, name_key, birth_year, death_year) VALUES ($1, $2, $3, $4)
         ON CONFLICT (name_key) DO UPDATE SET
           birth_year = COALESCE(author.birth_year, EXCLUDED.birth_year),
           death_year = COALESCE(author.death_year, EXCLUDED.death_year)
         RETURNING id`,
        [a.name, a.nameKey, a.birthYear, a.deathYear]
      );
      await db.query(
        `INSERT INTO book_author (book_id, author_id, document_id, version, source_url, supporting_text, method)
         VALUES ($1, $2, $3, $4, $5, $6, 'selector') ON CONFLICT DO NOTHING`,
        [book.id, author.id, ...prov, a.supportingText]
      );
    }

    // 5. Subjects and categories.
    for (const sub of facts.subjects) {
      await db.query(
        `INSERT INTO book_subject (book_id, kind, name, name_key, document_id, version, source_url, supporting_text, method)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'selector') ON CONFLICT DO NOTHING`,
        [book.id, sub.kind, sub.name, sub.nameKey, ...prov, sub.supportingText]
      );
    }

    const orphans = await removeOrphans(db);
    // The AI step is needed if there is a description and it was not read for this version yet.
    const {
      rows: [llm],
    } = await db.query(`SELECT COUNT(*)::int AS n FROM book_subject WHERE document_id = $1 AND version = $2 AND method = 'llm'`, [doc.id, doc.version]);
    return {
      title: doc.title,
      version: doc.version,
      bookId: book.id,
      authors: facts.authors.length,
      subjects: facts.subjects.length,
      description: facts.description,
      needsLlm: Boolean(facts.description) && llm.n === 0,
      removedOld,
      orphans,
    };
  });
}

// Saves the AI's checked facts (place / period) for one page version.
// Skipped if the page changed in the meantime (the facts would belong to an old version).
async function saveLlmFacts(documentId, version, facts, description) {
  return inTransaction(async (db) => {
    const {
      rows: [src],
    } = await db.query(
      `SELECT s.book_id, s.source_url FROM book_source s JOIN documents d ON d.id = s.document_id
       WHERE s.document_id = $1 AND s.version = $2 AND d.version = $2 AND NOT d.removed`,
      [documentId, version]
    );
    if (!src) return 0;
    let saved = 0;
    for (const f of facts) {
      const r = await db.query(
        `INSERT INTO book_subject (book_id, kind, name, name_key, document_id, version, source_url, supporting_text, method)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'llm') ON CONFLICT DO NOTHING`,
        [src.book_id, f.kind, f.name, f.nameKey, documentId, version, src.source_url, description]
      );
      saved += r.rowCount;
    }
    return saved;
  });
}

module.exports = { saveFacts, saveLlmFacts, removeOrphans };
