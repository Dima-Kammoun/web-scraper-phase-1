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
};
