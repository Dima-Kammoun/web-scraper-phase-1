// Try the hybrid search from PowerShell (the worker must be running: npm run worker).
//   npm run search -- "book about a wicked priest"
//   npm run search -- "Agatha Christie" --site onlinebooks
//   npm run search -- "gothic novel" --mode merged
const pool = require('../src/db');
const { hybridSearch } = require('../src/hybridSearch');
const { closeQueue } = require('../src/queue');

function option(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const q = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && !(all[i - 1] || '').startsWith('--'));
  if (!q) throw new Error('Give a question, for example: npm run search -- "book about a wicked priest"');
  const site = option('site');
  const mode = option('mode') || 'section';

  const results = await hybridSearch(q, { site, mode, limit: 10 });
  console.log(`\nSearch: "${q}"  (mode: ${mode}${site ? `, site: ${site}` : ''})\n`);
  console.table(
    results.map((r) => ({
      title: r.title.slice(0, 32),
      site: r.site,
      part: r.headingPath.split(' > ').slice(1).join(' > ').slice(0, 26),
      'word place': r.keywordRank ?? '-',
      'meaning place': r.vectorRank ?? '-',
      'mixed score': r.rrfScore,
    }))
  );
  if (results[0]) console.log(`Best piece: ${results[0].url}\n  "${results[0].snippet.slice(0, 160)}"`);
}

main()
  .catch((err) => {
    console.error('Search failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeQueue();
    await pool.end();
  });
