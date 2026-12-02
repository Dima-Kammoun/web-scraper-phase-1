// User accounts, stored in the `users` table.
// Passwords are never saved as-is: we save "salt:hash", made with scrypt (built into Node.js).
//   salt = random text, different for every user
//   hash = scramble(password + salt) -> cannot be turned back into the password
const crypto = require('crypto');
const { promisify } = require('util');
const pool = require('./db');

const scrypt = promisify(crypto.scrypt);
const ROLES = ['admin', 'viewer'];

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scrypt(String(password), salt, 64);
  return `${salt}:${hash.toString('hex')}`;
}

// Scrambles the typed password with the same salt and compares the results.
async function verifyPassword(password, stored) {
  const [salt, hashHex] = String(stored).split(':');
  if (!salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(String(password), salt, expected.length);
  return crypto.timingSafeEqual(actual, expected); // compares without leaking timing hints
}

async function findUser(username) {
  const { rows } = await pool.query(`SELECT id, username, password_hash, role FROM users WHERE username = $1`, [username]);
  return rows[0] || null;
}

// Adds a user, or changes the password/role if the username already exists.
async function saveUser(username, password, role) {
  if (!username || !password) throw new Error('username and password are required');
  if (!ROLES.includes(role)) throw new Error(`role must be one of: ${ROLES.join(', ')}`);
  const passwordHash = await hashPassword(password);
  const { rows } = await pool.query(
    `INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)
     ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role
     RETURNING id, username, role`,
    [username, passwordHash, role]
  );
  return rows[0];
}

async function listUsers() {
  const { rows } = await pool.query(`SELECT id, username, role, created_at FROM users ORDER BY id`);
  return rows;
}

module.exports = { hashPassword, verifyPassword, findUser, saveUser, listUsers, ROLES };
