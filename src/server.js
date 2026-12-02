// Turns the API on.  Start it with:  npm start   ->  http://localhost:3000  (manual at /docs)
const config = require('./config');
const pool = require('./db');
const { createApp } = require('./api');
const { stopCurrentCrawl, runningCrawlId } = require('./crawlManager');

if (!config.jwtSecret) {
  console.error('JWT_SECRET is missing. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

const app = createApp();
const server = app.listen(config.port, () => {
  console.log(`API running at http://localhost:${config.port}`);
  console.log(`API manual (Swagger) at http://localhost:${config.port}/docs`);
});

// Ctrl+C: stop a running crawl after its current page, then close everything.
let closing = false;
process.on('SIGINT', () => {
  if (closing) process.exit(1);
  closing = true;
  console.log('\nShutting down...');
  stopCurrentCrawl();
  server.close();
  const wait = setInterval(async () => {
    if (runningCrawlId() === null) {
      clearInterval(wait);
      await pool.end();
      process.exit(0);
    }
  }, 200);
});
