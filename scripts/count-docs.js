// Health check: how many book pages (documents) are saved for each site?
//   npm run count
// We run this before building Phase 2, to be sure the Phase 1 data is still there.
const pool = require('../src/db');

async function main() {
  const { rows } = await pool.query(
    `SELECT site,
            count(*)::int AS documents,                       -- all saved book pages
            count(*) FILTER (WHERE removed)::int AS removed,  -- pages that disappeared from the site
            max(crawled_at) AS last_crawled                   -- when we last saved one
     FROM documents
     GROUP BY site
     ORDER BY site`
  );
  if (rows.length === 0) {
    console.log('The database has NO documents. Run "npm run crawl" first.');
  } else {
    console.table(rows);
  }
  await pool.end();
}

main().catch(async (err) => {
  console.error('Could not count documents:', err.message);
  await pool.end();
  process.exit(1);
});
