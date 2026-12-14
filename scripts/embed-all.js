// Puts one "embed-chunk" job in the waiting line for every piece that has no fingerprint yet.
//   npm run embed-all
// The worker (npm run worker) then does the real work. Safe to run again:
// pieces already done are not added, and a job for a finished piece just skips it.
// If Qdrant is empty (e.g. after restoring db/dump/scraper.dump), all pieces are stored again from the cache.
const pool = require('../src/db');
const { addJobs, closeQueue } = require('../src/queue');
const { ensureCollection, countVectors } = require('../src/vectorStore');

async function main() {
  await ensureCollection(); // check Qdrant is running before adding thousands of jobs

  // After restoring the database dump (or with a new, empty Qdrant), the pieces say "done" but Qdrant
  // has no vectors: mark them not done, so they are added again. Their vectors come from the notebook
  // (embedding_cache), so the AI is not asked. Also forced with: npm run embed-all -- --rebuild
  if (process.argv.includes('--rebuild') || (await countVectors()) === 0) {
    const reset = await pool.query(`UPDATE chunks SET embedded_at = NULL WHERE active AND embedded_at IS NOT NULL`);
    if (reset.rowCount) console.log(`Qdrant is empty (or --rebuild): ${reset.rowCount} pieces will be stored again from the notebook.`);
  }

  const { rows } = await pool.query(`SELECT id FROM chunks WHERE active AND embedded_at IS NULL ORDER BY id`);
  if (rows.length === 0) {
    console.log('Every active piece already has its fingerprint. (Did you run "npm run chunk-all"?)');
  } else {
    await addJobs('embed-chunk', rows.map((r) => ({ chunkId: r.id })));
    console.log(`Added ${rows.length} "embed-chunk" jobs to the waiting line.`);
    console.log('Start the worker (npm run worker) to do them, if it is not running yet.');
  }
  console.log(`Fingerprints already stored in Qdrant: ${await countVectors()}`);

  await closeQueue();
  await pool.end();
}

main().catch(async (err) => {
  console.error('Could not add the jobs:', err.message);
  if (/fetch failed|ECONNREFUSED/i.test(err.message)) console.error('Is Qdrant running? Start it: cd C:\\qdrant; .\\qdrant.exe');
  await closeQueue();
  await pool.end();
  process.exit(1);
});
