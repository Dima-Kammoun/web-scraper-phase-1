// Reads settings from the .env file into process.env, then exports them.
// Every other file gets its settings from here, never hard-coded.
require('dotenv').config({ quiet: true });

module.exports = {
  databaseUrl: process.env.DATABASE_URL,
  userAgent:
    process.env.USER_AGENT ||
    'BookScraperBot/1.0 (student project; contact: https://github.com/Dima-Kammoun/web-scraper-phase-1)',
};
