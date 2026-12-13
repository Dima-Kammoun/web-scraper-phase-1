// Cuts ALL saved book pages into pieces (chunks), in both modes ('section' and 'merged').
//   npm run chunk-all                 -> cut new or changed pages (pages already cut are skipped)
//   npm run chunk-all -- --rebuild    -> start again from zero: delete all pieces and Qdrant's
//                                        fingerprints (after changing how pages are cut).
//                                        The fingerprint notebook (embedding_cache) is KEPT, so
//                                        pieces whose text did not change are not sent to the AI again.
// After this, run "npm run embed-all" to make the fingerprints.
const fs = require('fs');
const path = require('path');
const pool = require('../src/db');
const { saveChunks } = require('../src/chunkStore');
const { deleteCollection } = require('../src/vectorStore');

async function rebuild() {
  console.log('Rebuild: deleting all pieces and the Qdrant collection (the notebook is kept)...');
  await pool.query(`DROP TABLE IF EXISTS chunks`);
  // Re-create the chunks table from db/schema.sql (every other table is left as it is).
  await pool.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  await deleteCollection();
}

async function main() {
  if (process.argv.includes('--rebuild')) await rebuild();

  const { rows: docs } = await pool.query(`SELECT id, site, title FROM documents ORDER BY id`);
  console.log(`Cutting ${docs.length} pages into pieces...`);

  for (const [i, doc] of docs.entries()) {
    const chunks = await saveChunks(pool, doc.id);
    const section = chunks.filter((c) => c.mode === 'section').length;
    const merged = chunks.filter((c) => c.mode === 'merged').length;
    // Show a few examples, then only every 100th page, so the screen stays readable.
    if (i < 5 || i % 100 === 0) console.log(`  [${doc.site}] ${doc.title} -> ${section} pieces (section), ${merged} (merged)`);
  }

  const { rows } = await pool.query(
    `SELECT mode, count(*)::int AS pieces, round(avg(length(text)))::int AS avg_letters, max(length(text)) AS max_letters
     FROM chunks WHERE active GROUP BY mode ORDER BY mode`
  );
  console.log('\nPieces in use (active):');
  console.table(rows);
  await pool.end();
}

main().catch(async (err) => {
  console.error('Chunking failed:', err.message);
  await pool.end();
  process.exit(1);
});
