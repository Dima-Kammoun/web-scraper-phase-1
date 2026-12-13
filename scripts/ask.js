// Ask a question from PowerShell (the worker must be running: npm run worker).
//   npm run ask -- "Who wrote The Italian?"
//   npm run ask -- "Who wrote The Italian?" --site standardebooks --mode merged
const pool = require('../src/db');
const { ask } = require('../src/ask');
const { closeQueue } = require('../src/queue');

function option(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const question = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && !(all[i - 1] || '').startsWith('--'));
  if (!question) throw new Error('Give a question, for example: npm run ask -- "Who wrote The Italian?"');

  const started = Date.now();
  const result = await ask(question, { site: option('site'), mode: option('mode') || 'section' });

  console.log(`\nQuestion: ${question}\n`);
  console.log(`Answer: ${result.answer}\n`);
  for (const c of result.citations) {
    console.log(`[${c.n}] ${c.title} (${c.site}) — ${c.headingPath.split(' > ').slice(1).join(' > ') || 'top of the page'}`);
    console.log(`    ${c.url}`);
    console.log(`    "${c.snippet}"`);
  }
  if (result.removedCitations && result.removedCitations.length) {
    console.log(`\n(Removed citations to sources we never gave the AI: ${result.removedCitations.map((n) => `[${n}]`).join(' ')})`);
  }
  console.log(`\n${result.sources.length} pieces were given to the AI. Time: ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

main()
  .catch((err) => {
    console.error('Ask failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeQueue();
    await pool.end();
  });
