// Checks every question in eval/questions.json against the pages stored in the database:
//   - answerable questions: every source URL exists, and every key fact (mustInclude)
//     is written in at least one of its source pages (text or site fields)
//   - unanswerable questions: the forbidden words (notInSources) are NOT in the pages
//     where someone would look for the answer (checkPages)
//   npm run eval:check
const fs = require('fs');
const path = require('path');
const pool = require('../src/db');

const COUNTS = { single_fact: 10, multi_source: 6, multi_hop: 8, listing: 2, unanswerable: 4 };

// Everything a page says, in lower case: title + text + site fields (author, subjects, price...).
async function pageText(url) {
  const { rows } = await pool.query(`SELECT title, body_text, fields FROM documents WHERE url = $1 AND NOT removed`, [url]);
  if (!rows[0]) return null;
  const { title, body_text: body, fields } = rows[0];
  return `${title}\n${body}\n${JSON.stringify(fields)}`.toLowerCase();
}

async function main() {
  const { questions } = JSON.parse(fs.readFileSync(path.join(__dirname, 'questions.json'), 'utf8'));
  let problems = 0;
  const problem = (q, message) => {
    problems++;
    console.log(`  ✗ ${q.id}: ${message}`);
  };

  // The right number of questions per category.
  for (const [category, expected] of Object.entries(COUNTS)) {
    const found = questions.filter((q) => q.category === category).length;
    console.log(`${category}: ${found} questions (needs ${expected}) ${found === expected ? '✓' : '✗'}`);
    if (found !== expected) problems++;
  }
  console.log('');

  for (const q of questions) {
    if (q.category === 'unanswerable') {
      for (const url of q.checkPages) {
        const text = await pageText(url);
        if (text === null) problem(q, `page not in the database: ${url}`);
        else for (const word of q.notInSources) if (text.includes(word.toLowerCase())) problem(q, `"${word}" IS written in ${url}`);
      }
      continue;
    }
    const texts = [];
    for (const url of q.sourceUrls) {
      const text = await pageText(url);
      if (text === null) problem(q, `source page not in the database: ${url}`);
      else texts.push(text);
    }
    const all = texts.join('\n').replace(/(\d),(\d)/g, '$1$2');
    for (const fact of q.mustInclude) {
      if (!fact.some((spelling) => all.includes(spelling.toLowerCase().replace(/(\d),(\d)/g, '$1$2')))) {
        problem(q, `none of ${JSON.stringify(fact)} is written in its source pages`);
      }
    }
  }

  console.log(problems === 0 ? `All ${questions.length} questions checked against the pages ✓` : `\n${problems} problem(s) found`);
  await pool.end();
  process.exitCode = problems === 0 ? 0 : 1;
}

main().catch(async (err) => {
  console.error(err.message);
  await pool.end();
  process.exit(1);
});
