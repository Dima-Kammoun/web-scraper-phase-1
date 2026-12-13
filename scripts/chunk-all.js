// Cuts ALL saved book pages into pieces (chunks), in both modes ('section' and 'merged').
//   npm run chunk-all
// Safe to run again: pages already cut are skipped, new or changed pages are cut.
const pool = require('../src/db');
const { saveChunks } = require('../src/chunkStore');

async function main() {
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
