// Track 2, part 3: saves the facts of ONE page into the 5 tables (see db/migrations/001_track2_tables.sql).
//   saveFacts(documentId)            -> fixed-spot facts (src/extract.js)
//   saveLlmFacts(documentId, version, facts) -> AI facts (src/extractLlm.js)
//
// Merging: a book or author that already exists (same key) is reused, never added twice:
//   "Austen, Jane, 1775-1817" (Online Books) and "Jane Austen" (Standard Ebooks) -> 1 author row.
//   Rule 1: same name key. Rule 2 (looser, only for authors of the SAME book): see looseSameAuthor
//   in src/extract.js ("M. Artsybashev" = "Mikhail Artsybashev"). Each page keeps the name exactly
//   as it wrote it in book_author.supporting_text, so the other spellings are never lost.
// Updates: before saving, this page's rows from OLDER versions are deleted. Then any book or author
// that no page supports any more is deleted too. So facts only an old page version said disappear.
const pool = require('./db');
const { extractFacts, looseSameAuthor } = require('./extract');

// Deletes books with no page left, and authors with no book left.
async function removeOrphans(db) {
  const books = await db.query(`DELETE FROM book b WHERE NOT EXISTS (SELECT 1 FROM book_source s WHERE s.book_id = b.id)`);
  const authors = await db.query(`DELETE FROM author a WHERE NOT EXISTS (SELECT 1 FROM book_author ba WHERE ba.author_id = a.id)`);
  return { books: books.rowCount, authors: authors.rowCount };
}

// Two author rows are one person: every link moves to "keep", the other row's name becomes an alias.
async function mergeAuthors(db, dropId, keepId) {
  if (dropId === keepId) return;
  await db.query(
    `DELETE FROM book_author d WHERE d.author_id = $1 AND EXISTS
       (SELECT 1 FROM book_author k WHERE k.author_id = $2 AND k.book_id = d.book_id AND k.document_id = d.document_id)`,
    [dropId, keepId]
  );
  await db.query(`UPDATE book_author SET author_id = $2 WHERE author_id = $1`, [dropId, keepId]);
  await db.query(
    `UPDATE author k SET
       aliases    = ARRAY(SELECT DISTINCT unnest(k.aliases || d.aliases || d.name)),
       alias_keys = ARRAY(SELECT DISTINCT unnest(k.alias_keys || d.alias_keys || d.name_key)),
       birth_year = COALESCE(k.birth_year, d.birth_year),
       death_year = COALESCE(k.death_year, d.death_year)
     FROM author d WHERE k.id = $2 AND d.id = $1`,
    [dropId, keepId]
  );
  await db.query(`DELETE FROM author WHERE id = $1`, [dropId]);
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

    // The AI facts of this page version move with the page if its book record changed.
    await db.query(`UPDATE book_subject SET book_id = $1 WHERE document_id = $2 AND method = 'llm' AND book_id <> $1`, [book.id, doc.id]);

    // 4. Authors. Rule 1: same name key, or a spelling already known as an alias.
    //    Rule 2 (looser): an author of this SAME book from another page fits (looseSameAuthor).
    //    If both rules find a different row, the two rows are one person: they are merged.
    const bookAuthors = (
      await db.query(
        `SELECT DISTINCT a.id, a.name_key FROM author a JOIN book_author ba ON ba.author_id = a.id
         WHERE ba.book_id = $1 AND ba.document_id <> $2`,
        [book.id, doc.id]
      )
    ).rows;
    for (const a of facts.authors) {
      const {
        rows: [known],
      } = await db.query(
        `SELECT id FROM author WHERE name_key = $1 OR $1 = ANY(alias_keys) ORDER BY (name_key = $1) DESC, id LIMIT 1`,
        [a.nameKey]
      );
      const loose = bookAuthors.find((x) => x.id !== known?.id && x.name_key !== a.nameKey && looseSameAuthor(a, x.name_key));
      let authorId;
      if (loose) {
        authorId = loose.id;
        if (known) await mergeAuthors(db, known.id, loose.id);
        await db.query(
          `UPDATE author SET aliases = ARRAY(SELECT DISTINCT unnest(aliases || $2::text)),
                             alias_keys = ARRAY(SELECT DISTINCT unnest(alias_keys || $3::text))
           WHERE id = $1 AND name_key <> $3`,
          [authorId, a.name, a.nameKey]
        );
      } else if (known) {
        authorId = known.id;
      } else {
        authorId = (
          await db.query(`INSERT INTO author (name, name_key) VALUES ($1, $2)
             ON CONFLICT (name_key) DO UPDATE SET name = author.name RETURNING id`, [a.name, a.nameKey])
        ).rows[0].id;
      }
      // Missing birth/death years are filled in from this page.
      await db.query(
        `UPDATE author SET birth_year = COALESCE(birth_year, $2), death_year = COALESCE(death_year, $3) WHERE id = $1`,
        [authorId, a.birthYear, a.deathYear]
      );
      await db.query(
        `INSERT INTO book_author (book_id, author_id, document_id, version, source_url, supporting_text, method)
         VALUES ($1, $2, $3, $4, $5, $6, 'selector') ON CONFLICT DO NOTHING`,
        [book.id, authorId, ...prov, a.supportingText]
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
