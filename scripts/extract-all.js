// Track 2: puts one "extract-document" job in the waiting line for every page of the 3 book sites.
//   npm run extract-all
// The worker (npm run worker) then reads each page's facts into the 5 tables, and adds an
// "extract-llm" job for each description the AI has not read yet. Safe to run again.
const pool = require('../src/db');
const { addJobs, closeQueue } = require('../src/queue');
const { SITES } = require('../src/extract');

async function main() {
  const { rows } = await pool.query(`SELECT id FROM documents WHERE site = ANY($1) ORDER BY id`, [SITES]);
  await addJobs('extract-document', rows.map((r) => ({ documentId: r.id })));
  console.log(`Added ${rows.length} "extract-document" jobs (sites: ${SITES.join(', ')}).`);
  console.log('Start the worker (npm run worker) to do them, then see the result: npm run entities');
  await closeQueue();
  await pool.end();
}

main().catch(async (err) => {
  console.error('Could not add the jobs:', err.message);
  await closeQueue();
  await pool.end();
  process.exit(1);
});
