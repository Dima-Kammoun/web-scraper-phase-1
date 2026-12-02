// Starts crawls from the API and lets them run in the background.
// Only one crawl at a time (we have a single process and one speed limit per site).
const pool = require('./db');
const { startCrawl, runCrawl } = require('./crawler');

let current = null; // { id, stop } of the crawl that is running right now

function runningCrawlId() {
  return current ? current.id : null;
}

// Creates the crawl, starts it in the background, and returns at once with its row.
async function launchCrawl(options, log = console.log) {
  if (current) {
    const err = new Error(`Crawl #${current.id} is still running`);
    err.status = 409;
    throw err;
  }
  const crawl = await startCrawl(options);
  let stopRequested = false;
  current = { id: crawl.id, stop: () => (stopRequested = true) };

  // Not awaited on purpose: the API answers now, the crawl keeps going.
  runCrawl(crawl.id, { shouldStop: () => stopRequested, log })
    .then((status) => log(`Crawl #${crawl.id} ${status}`))
    .catch(async (err) => {
      log(`Crawl #${crawl.id} crashed: ${err.message}`);
      await pool.query(`UPDATE crawls SET status = 'failed' WHERE id = $1`, [crawl.id]).catch(() => {});
    })
    .finally(() => {
      current = null;
    });
  return crawl;
}

// Asks the running crawl to stop after the page it is on (used when the server shuts down).
function stopCurrentCrawl() {
  if (current) current.stop();
}

module.exports = { launchCrawl, runningCrawlId, stopCurrentCrawl };
