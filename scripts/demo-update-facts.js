// Track 2 demo: shows that facts supported only by an OLD page version are removed.
//   npm run demo:update-facts
// It pretends the "A Light in the Attic" page changed (new version: new title, price, category),
// re-reads its facts, shows the result, then puts the page back exactly as it was.
const pool = require('../src/db');
const { saveFacts } = require('../src/entityStore');

async function show(label, documentId, oldTitle) {
  const {
    rows: [r],
  } = await pool.query(
    `SELECT b.id, b.title, s.version, s.price,
            (SELECT string_agg(kind || ': ' || name, ', ') FROM book_subject x WHERE x.document_id = s.document_id) AS subjects
     FROM book_source s JOIN book b ON b.id = s.book_id WHERE s.document_id = $1`,
    [documentId]
  );
  const {
    rows: [old],
  } = await pool.query(`SELECT COUNT(*)::int AS n FROM book WHERE title = $1`, [oldTitle]);
  console.log(`${label}: book ${r.id} "${r.title}", page version ${r.version}, price ${r.price}, ${r.subjects}`);
  console.log(`${' '.repeat(label.length)}  books still called "${oldTitle}": ${old.n}\n`);
}

async function main() {
  const {
    rows: [doc],
  } = await pool.query(`SELECT id, title, fields, version FROM documents WHERE site = 'books' AND title = 'A Light in the Attic'`);
  if (!doc) throw new Error('page "A Light in the Attic" not found');
  const set = (version, title, fields) =>
    pool.query(`UPDATE documents SET version = $2, title = $3, fields = $4 WHERE id = $1`, [doc.id, version, title, fields]);

  try {
    await show('1. Now               ', doc.id, doc.title);
    await set(doc.version + 1, `${doc.title} (New Edition)`, { ...doc.fields, price: 40, category: 'Humor' });
    await saveFacts(doc.id);
    await show('2. Page changed (v+1)', doc.id, doc.title);
  } finally {
    await set(doc.version, doc.title, doc.fields); // always put the page back
    await saveFacts(doc.id);
  }
  await show('3. Put back          ', doc.id, doc.title);
  await pool.end();
}

main().catch(async (err) => {
  console.error('Failed:', err.message);
  await pool.end();
  process.exit(1);
});
