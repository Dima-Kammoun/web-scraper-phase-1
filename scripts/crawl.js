// Command-line crawler.
//   npm run crawl                          -> resume an unfinished crawl, or start a new full crawl
//   npm run crawl -- --sites books --max-pages 20
//   npm run crawl -- --mode incremental
//   npm run crawl -- --new                 -> start a new crawl even if one is unfinished
// Press Ctrl+C once to stop safely (the current page finishes first).
const pool = require('../src/db');
const { closeQueue } = require('../src/queue');
const { startCrawl, runCrawl, findUnfinishedCrawl } = require('../src/crawler');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i++;
    } else args[key] = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  let stopping = false;
  process.on('SIGINT', () => {
    if (stopping) process.exit(1); // second Ctrl+C: quit immediately
    stopping = true;
    console.log('\nStopping after the current page... (Ctrl+C again to force)');
  });

  let crawl = args.new ? null : await findUnfinishedCrawl();
  if (crawl) {
    console.log(`Resuming crawl #${crawl.id} (${crawl.sites.join(', ')})`);
  } else {
    crawl = await startCrawl({
      mode: args.mode || 'full',
      sites: args.sites ? args.sites.split(',') : undefined,
      maxPages: args['max-pages'] ? Number(args['max-pages']) : undefined,
      maxDepth: args['max-depth'] ? Number(args['max-depth']) : undefined,
    });
    console.log(`Started crawl #${crawl.id}: ${crawl.mode}, sites ${crawl.sites.join(', ')}, max ${crawl.max_pages} pages/site, depth ${crawl.max_depth}`);
  }

  const status = await runCrawl(crawl.id, { shouldStop: () => stopping });
  const {
    rows: [summary],
  } = await pool.query(`SELECT pages_fetched, errors FROM crawls WHERE id = $1`, [crawl.id]);
  console.log(`Crawl #${crawl.id} ${status}: ${summary.pages_fetched} pages fetched, ${summary.errors} errors`);
  await closeQueue(); // the crawler may have added re-indexing tasks
  await pool.end();
}

main().catch(async (err) => {
  console.error('Crawl failed:', err.message);
  await closeQueue(); // the crawler may have added re-indexing tasks
  await pool.end();
  process.exit(1);
});
