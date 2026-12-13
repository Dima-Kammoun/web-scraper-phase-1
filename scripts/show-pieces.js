// Shows the pieces (chunks) of one book page: which version they come from,
// and whether they are switched on (used in answers) or off (old version).
//   npm run pieces -- "The Time Machine"
//   npm run pieces -- "The Time Machine" --mode merged
const pool = require('../src/db');

async function main() {
  const title = process.argv[2];
  if (!title) throw new Error('Give a book title, for example: npm run pieces -- "The Time Machine"');
  const modeArg = process.argv.indexOf('--mode');
  const mode = modeArg > 0 ? process.argv[modeArg + 1] : 'section';

  const { rows: docs } = await pool.query(
    `SELECT id, site, title, version, removed FROM documents WHERE title ILIKE $1 ORDER BY id`,
    [`%${title}%`]
  );
  if (docs.length === 0) throw new Error(`No page with a title like "${title}"`);

  for (const doc of docs) {
    console.log(`\n${doc.title} (${doc.site}, document ${doc.id}) — current version: ${doc.version}${doc.removed ? ' (REMOVED from the website)' : ''}`);
    const { rows } = await pool.query(
      `SELECT version, chunk_index, active, embedded_at IS NOT NULL AS has_fingerprint, heading_path, text
       FROM chunks WHERE document_id = $1 AND mode = $2 ORDER BY version, chunk_index`,
      [doc.id, mode]
    );
    console.table(
      rows.map((r) => ({
        version: r.version,
        piece: r.chunk_index,
        status: r.active ? 'ON (used)' : 'off (old)',
        fingerprint: r.has_fingerprint ? 'yes' : 'not yet',
        text: r.text.slice(r.text.indexOf('\n') + 1).replace(/\n/g, ' | ').slice(0, 70),
      }))
    );
  }
  await pool.end();
}

main().catch(async (err) => {
  console.error(err.message);
  await pool.end();
  process.exit(1);
});
