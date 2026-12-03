// Deletes all crawled data (crawls, pages, documents, versions, tables, links, failed URLs)
// but KEEPS the user accounts. Use it to start fresh before a big crawl.
//   npm run db:reset
const pool = require('../src/db');

async function main() {
  await pool.query(
    `TRUNCATE crawls, pages, documents, document_versions, doc_tables, links, failed_urls
     RESTART IDENTITY CASCADE`
  );
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM users');
  console.log(`Crawl data deleted. ${rows[0].n} user account(s) kept.`);
  await pool.end();
}

main().catch(async (err) => {
  console.error('Reset failed:', err.message);
  await pool.end();
  process.exit(1);
});
