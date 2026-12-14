// Writes a compressed copy of the whole database to db/dump/scraper.dump (a Phase 2 deliverable).
//   npm run db:dump
// Left out on purpose:
//   - the DATA of the users table (password hashes must not be shared); the table itself is kept,
//     and `npm run db:setup` creates the accounts from .env again
//   - the pgboss schema (job queue history); pg-boss rebuilds it when the worker starts
// Restore into an empty database:
//   pg_restore --no-owner -d <DATABASE_URL> db/dump/scraper.dump   then   npm run db:setup
// Qdrant is not in the dump: `npm run embed-all` refills it from embedding_cache (no AI calls needed).
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const config = require('../src/config');

const OUT = path.join(__dirname, '..', 'db', 'dump', 'scraper.dump');
const PG_DUMP = process.env.PG_DUMP || 'C:/Program Files/PostgreSQL/19/bin/pg_dump.exe';

fs.mkdirSync(path.dirname(OUT), { recursive: true });
execFileSync(
  fs.existsSync(PG_DUMP) ? PG_DUMP : 'pg_dump',
  ['--format=custom', '--compress=9', '--no-owner', '--exclude-table-data=users', '--exclude-schema=pgboss', `--file=${OUT}`, `--dbname=${config.databaseUrl}`],
  { stdio: 'inherit' }
);
console.log(`Written ${path.relative(process.cwd(), OUT)} (${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB)`);
