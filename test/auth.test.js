// Tests for login and the role check (the "bouncer"). No database needed.
process.env.JWT_SECRET = 'test-secret';

const test = require('node:test');
const assert = require('node:assert');
const { login: realLogin, requireRole } = require('../src/auth');
const { hashPassword, verifyPassword } = require('../src/users');

// A fake "users table" in memory, so these tests do not need the database.
let fakeUsers;
const findFake = async (name) => fakeUsers.find((u) => u.username === name) || null;
const login = (username, password) => realLogin(username, password, findFake);

test.before(async () => {
  fakeUsers = [
    { username: 'admin', role: 'admin', password_hash: await hashPassword('admin-pass') },
    { username: 'viewer', role: 'viewer', password_hash: await hashPassword('viewer-pass') },
  ];
});

// Runs the bouncer with a fake request and reports what happened.
function check(role, token) {
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {} };
  const result = { status: 200, passed: false };
  const res = {
    status(code) {
      result.status = code;
      return this;
    },
    json() {},
  };
  requireRole(role)(req, res, () => (result.passed = true));
  return result;
}

test('passwords are stored scrambled, and only the right one matches', async () => {
  const stored = await hashPassword('secret123');
  assert.ok(!stored.includes('secret123'));
  assert.strictEqual(await verifyPassword('secret123', stored), true);
  assert.strictEqual(await verifyPassword('secret124', stored), false);
  // Same password twice -> different stored text (random salt)
  assert.notStrictEqual(stored, await hashPassword('secret123'));
});

test('correct password gives a token, wrong password gives nothing', async () => {
  assert.ok((await login('viewer', 'viewer-pass')).token);
  assert.strictEqual(await login('viewer', 'wrong'), null);
  assert.strictEqual(await login('nobody', 'viewer-pass'), null);
});

test('no token -> 401', () => {
  assert.deepStrictEqual(check('viewer', null), { status: 401, passed: false });
});

test('fake token -> 401', () => {
  assert.strictEqual(check('viewer', 'not-a-real-token').status, 401);
});

test('viewer can read but cannot do admin things (403)', async () => {
  const { token } = await login('viewer', 'viewer-pass');
  assert.strictEqual(check('viewer', token).passed, true);
  assert.deepStrictEqual(check('admin', token), { status: 403, passed: false });
});

test('admin can do admin AND viewer things', async () => {
  const { token } = await login('admin', 'admin-pass');
  assert.strictEqual(check('admin', token).passed, true);
  assert.strictEqual(check('viewer', token).passed, true);
});
