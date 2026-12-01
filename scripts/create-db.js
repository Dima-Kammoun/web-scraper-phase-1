// One-time helper: creates the "scraper" database if it doesn't exist yet.
const { Client } = require('pg');
const config = require('../src/config');

async function main() {
  const url = new URL(config.databaseUrl);
  const dbName = url.pathname.slice(1); // "/scraper" -> "scraper"

  // Connect to the built-in "postgres" database first,
  // because our database doesn't exist yet.
  url.pathname = '/postgres';
  const client = new Client({ connectionString: url.toString() });
  await client.connect();

  const result = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (result.rowCount === 0) {
    await client.query(`CREATE DATABASE "${dbName}"`);
    console.log(`Created database "${dbName}"`);
  } else {
    console.log(`Database "${dbName}" already exists`);
  }
  await client.end();
}

main().catch((err) => {
  console.error('Failed:', err.message);
  process.exit(1);
});
