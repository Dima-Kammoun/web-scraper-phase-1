// Login and permission checks for the API.
//
//  1. POST /auth/login with username + password  ->  a signed "ticket" (a JWT token)
//  2. Every other request shows that ticket in a header:  Authorization: Bearer <ticket>
//  3. requireRole('viewer') / requireRole('admin') checks the ticket before the request goes through.
const jwt = require('jsonwebtoken');
const config = require('./config');
const { findUser, verifyPassword } = require('./users');

// An admin is allowed to do everything a viewer can do, and more.
const ROLE_LEVEL = { viewer: 1, admin: 2 };

function secret() {
  if (!config.jwtSecret) throw new Error('JWT_SECRET is not set in .env');
  return config.jwtSecret;
}

// Checks username + password against the `users` table.
// Returns { token, user } or null if wrong. (`find` can be swapped for a fake one in tests.)
async function login(username, password, find = findUser) {
  if (!username || !password) return null;
  const user = await find(String(username));
  if (!user || !(await verifyPassword(password, user.password_hash))) return null;
  const token = jwt.sign({ sub: user.username, role: user.role }, secret(), { expiresIn: '12h' });
  return { token, user: { username: user.username, role: user.role } };
}

// The "bouncer". Use it in front of a route: app.get('/failed', requireRole('admin'), ...)
function requireRole(role) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Please log in (missing token)' });

    let payload;
    try {
      payload = jwt.verify(token, secret()); // fails if the ticket was faked or is expired
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token, please log in again' });
    }
    if ((ROLE_LEVEL[payload.role] || 0) < ROLE_LEVEL[role]) {
      return res.status(403).json({ error: `This needs the ${role} role` });
    }
    req.user = { username: payload.sub, role: payload.role };
    next();
  };
}

module.exports = { login, requireRole };
