// Runs the database migrations in db/migrations/ (files like 001_track2_tables.sql), in name order.
// A small table "schema_migrations" remembers which files already ran, so each one runs only once.
// Usage: npm run migrate
const fs = require('fs');
const path = require('path');
const pool = require('../src/db');

const FOLDER = path.join(__dirname, '..', 'db', 'migrations');

async function main() {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name       TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  const done = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const files = fs.readdirSync(FOLDER).filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    if (done.has(file)) {
      console.log(`${file}: already applied`);
      continue;
    }
    const sql = fs.readFileSync(path.join(FOLDER, file), 'utf8');
    const client = await pool.connect();
    try {
      // All or nothing: if one line fails, nothing from this file is kept.
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log(`Applied ${file}`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw new Error(`${file}: ${err.message}`);
    } finally {
      client.release();
    }
  }
  await pool.end();
}

main().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
