// Makes sure every active piece has its fingerprint (embedding).
//   npm run embed-all
// Works in both modes:
//   - Qdrant not running: only pieces with NO fingerprint in PostgreSQL (embedding_cache) are sent to the
//     worker. Meaning search then uses the fingerprints saved in PostgreSQL.
//   - Qdrant running: every piece not yet in Qdrant is copied in (from the cache when it is there, so the
//     AI is not asked again), and pieces switched off while Qdrant was not running are switched off there too.
// If Qdrant is empty (e.g. after restoring db/dump/scraper.dump), all pieces are stored again from the cache.
// The worker (npm run worker) does the real work. Safe to run again.
const pool = require('../src/db');
const config = require('../src/config');
const { addJobs, closeQueue } = require('../src/queue');
const { ensureCollection, countVectors, deactivateChunks, qdrantIsDown } = require('../src/vectorStore');

async function qdrantRunning() {
  try {
    await ensureCollection();
    return true;
  } catch (err) {
    if (qdrantIsDown(err)) return false;
    throw err;
  }
}

async function main() {
  let rows;
  if (await qdrantRunning()) {
    // After restoring the database dump (or with a new, empty Qdrant), the pieces say "done" but Qdrant
    // has no vectors: mark them not done, so they are added again from the notebook (embedding_cache).
    // Also forced with: npm run embed-all -- --rebuild
    if (process.argv.includes('--rebuild') || (await countVectors()) === 0) {
      const reset = await pool.query(`UPDATE chunks SET embedded_at = NULL WHERE active AND embedded_at IS NOT NULL`);
      if (reset.rowCount) console.log(`Qdrant is empty (or --rebuild): ${reset.rowCount} pieces will be stored again from the notebook.`);
    }
    // Catch up: pieces switched off in PostgreSQL while Qdrant was not running are still "active" in Qdrant.
    const { rows: off } = await pool.query(`SELECT id FROM chunks WHERE NOT active AND embedded_at IS NOT NULL`);
    await deactivateChunks(off.map((r) => r.id));
    ({ rows } = await pool.query(`SELECT id FROM chunks WHERE active AND embedded_at IS NULL ORDER BY id`));
  } else {
    console.log('Qdrant is not running: fingerprints are kept in PostgreSQL only, and meaning search uses them from there.');
    ({ rows } = await pool.query(
      `SELECT c.id FROM chunks c
       WHERE c.active AND NOT EXISTS (SELECT 1 FROM embedding_cache e WHERE e.content_hash = c.content_hash AND e.model = $1)
       ORDER BY c.id`,
      [config.embedModel]
    ));
  }

  if (rows.length === 0) {
    console.log('Every active piece already has its fingerprint. (Did you run "npm run chunk-all"?)');
  } else {
    await addJobs('embed-chunk', rows.map((r) => ({ chunkId: r.id })));
    console.log(`Added ${rows.length} "embed-chunk" jobs to the waiting line.`);
    console.log('Start the worker (npm run worker) to do them, if it is not running yet.');
  }

  await closeQueue();
  await pool.end();
}

main().catch(async (err) => {
  console.error('Could not add the jobs:', err.message);
  await closeQueue();
  await pool.end();
  process.exit(1);
});
