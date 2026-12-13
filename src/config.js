// Reads settings from the .env file into process.env, then exports them.
// Every other file gets its settings from here, never hard-coded.
require('dotenv').config({ quiet: true });

const num = (name, fallback) => (process.env[name] ? Number(process.env[name]) : fallback);

module.exports = {
  databaseUrl: process.env.DATABASE_URL,
  userAgent:
    process.env.USER_AGENT ||
    'BookScraperBot/1.0 (student project; contact: https://github.com/Dima-Kammoun/web-scraper-phase-1)',
  requestDelayMs: num('REQUEST_DELAY_MS', 1000), // wait between requests to the same site
  requestTimeoutMs: num('REQUEST_TIMEOUT_MS', 15000), // give up on a request after this long
  maxAttempts: num('MAX_ATTEMPTS', 3), // tries per URL before it goes to failed_urls
  retryBaseDelayMs: num('RETRY_BASE_DELAY_MS', 1000), // first retry wait; doubles each time
  maxPages: num('MAX_PAGES', 150), // page limit per site per crawl
  maxDepth: num('MAX_DEPTH', 3), // how many clicks away from the start page

  // ---- Job queue (Phase 2) ----
  jobMaxAttempts: num('JOB_MAX_ATTEMPTS', 3), // tries per job before it goes to "failed-jobs"
  jobRetryDelaySeconds: num('JOB_RETRY_DELAY_SECONDS', 2), // first wait before a new try; doubles each time

  // ---- API ----
  port: num('PORT', 3000), // the API runs at http://localhost:3000
  jwtSecret: process.env.JWT_SECRET, // secret word used to sign login tickets
  // The first two accounts, created in the `users` table by "npm run db:setup".
  // After that, logins are checked against the database (see src/users.js).
  initialUsers: [
    { username: process.env.ADMIN_USERNAME || 'admin', password: process.env.ADMIN_PASSWORD, role: 'admin' },
    { username: process.env.VIEWER_USERNAME || 'viewer', password: process.env.VIEWER_PASSWORD, role: 'viewer' },
  ],
};
