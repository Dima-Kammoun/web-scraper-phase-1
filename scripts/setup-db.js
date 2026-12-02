// Creates all tables by running db/schema.sql. Safe to run many times.
const fs = require('fs');
const path = require('path');
const pool = require('../src/db');
const config = require('../src/config');
const { findUser, saveUser } = require('../src/users');

async function main() {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
  await pool.query(sql);
  const result = await pool.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
  );
  console.log('Tables ready:', result.rows.map((r) => r.table_name).join(', '));

  // First accounts, from .env. Only created if they do not exist yet
  // (a password changed later with "npm run user" is never overwritten).
  for (const u of config.initialUsers) {
    if (!u.password) continue;
    if (await findUser(u.username)) continue;
    await saveUser(u.username, u.password, u.role);
    console.log(`Created ${u.role} account "${u.username}"`);
  }
  await pool.end();
}

main().catch((err) => {
  console.error('Failed:', err.message);
  process.exit(1);
});
