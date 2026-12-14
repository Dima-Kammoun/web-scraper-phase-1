// Track 2, deduplication check: picks 20 merges (the same book or author found on several pages,
// saved as ONE record) and writes them to eval/merge-check.md for a hand check.
//   npm run merge-check
// The loosest merges come first (they are the ones most likely to be wrong):
//   1. authors merged by rule 2 (first names only "fit": "M. Artsybashev" = "Mikhail Artsybashev")
//   2. books whose titles differ between the pages ("Walden" / "Walden: or, Life in the Woods")
// The hand verdicts are kept in eval/merge-verdicts.json ({ "<key>": { "correct": true, "note": "..." } }),
// so running the script again keeps them. It also lists possible MISSED merges (same title, other author key).
const fs = require('fs');
const path = require('path');
const pool = require('../src/db');
const { simplify } = require('../src/normalize');

const TOTAL = 20;
const VERDICTS = path.join(__dirname, '..', 'eval', 'merge-verdicts.json');
const OUT = path.join(__dirname, '..', 'eval', 'merge-check.md');
const cell = (t) => String(t ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

async function main() {
  const verdicts = fs.existsSync(VERDICTS) ? JSON.parse(fs.readFileSync(VERDICTS, 'utf8')) : {};

  // 1. Authors merged by rule 2: they have alias spellings.
  const authors = (
    await pool.query(`
      SELECT a.id, a.name, a.name_key, a.aliases, a.birth_year, a.death_year,
             json_agg(json_build_object('site', d.site, 'written', ba.supporting_text, 'url', ba.source_url, 'book', b.title)
                      ORDER BY d.site, b.title) AS pages
      FROM author a
      JOIN book_author ba ON ba.author_id = a.id
      JOIN documents d ON d.id = ba.document_id
      JOIN book b ON b.id = ba.book_id
      WHERE cardinality(a.aliases) > 0
      GROUP BY a.id ORDER BY a.name`)
  ).rows.map((a) => ({
    key: `author:${a.name_key}`,
    type: 'author',
    record: `${a.name}${a.birth_year || a.death_year ? ` (${a.birth_year ?? '?'}–${a.death_year ?? '?'})` : ''}`,
    rule: `rule 2 (also written: ${a.aliases.join(', ')})`,
    pages: dedupePages(a.pages),
  }));

  // 2. Books on 2+ pages whose main titles are written differently (subtitle, case, apostrophes).
  const books = (
    await pool.query(`
      SELECT b.id, b.title, b.title_key, b.author_key,
             json_agg(json_build_object('site', s.site, 'written', s.title_on_page, 'url', s.source_url) ORDER BY s.site) AS pages,
             (SELECT string_agg(DISTINCT a.name, ', ') FROM book_author ba JOIN author a ON a.id = ba.author_id WHERE ba.book_id = b.id) AS authors
      FROM book b JOIN book_source s ON s.book_id = b.id
      GROUP BY b.id HAVING COUNT(*) > 1
      ORDER BY b.id`)
  ).rows
    .filter((b) => new Set(b.pages.map((p) => simplify(p.written))).size > 1)
    // the biggest difference in length first: subtitles cut are the loosest
    .sort((x, y) => spread(y.pages) - spread(x.pages) || x.id - y.id)
    .map((b) => ({
      key: `book:${b.title_key}|${b.author_key}`,
      type: 'book',
      record: `${b.title} — ${b.authors || 'no author'}`,
      rule: `same main title "${b.title_key}" + surname "${b.author_key}"`,
      pages: b.pages,
    }));

  const picked = [...authors, ...books].slice(0, TOTAL);

  // Possible missed merges: same main title, but different author keys (or one without author).
  const missed = (
    await pool.query(`
      SELECT b.title_key,
             json_agg(json_build_object('author_key', b.author_key, 'sites',
               (SELECT string_agg(s.site, ', ') FROM book_source s WHERE s.book_id = b.id)) ORDER BY b.author_key) AS records
      FROM book b GROUP BY b.title_key HAVING COUNT(*) > 1 ORDER BY b.title_key`)
  ).rows;

  const counts = (
    await pool.query(`SELECT
      (SELECT COUNT(*) FROM book)::int AS books,
      (SELECT COUNT(*) FROM (SELECT book_id FROM book_source GROUP BY book_id HAVING COUNT(*) > 1) x)::int AS merged_books,
      (SELECT COUNT(*) FROM author)::int AS authors,
      (SELECT COUNT(*) FROM (SELECT author_id FROM book_author GROUP BY author_id HAVING COUNT(DISTINCT document_id) > 1) x)::int AS merged_authors,
      (SELECT COUNT(*) FROM author WHERE cardinality(aliases) > 0)::int AS rule2`)
  ).rows[0];

  const checked = picked.filter((m) => verdicts[m.key]);
  const correct = checked.filter((m) => verdicts[m.key].correct).length;

  const lines = [
    '# Merge check (Track 2 deduplication)',
    '',
    `Made by \`npm run merge-check\` on ${new Date().toISOString().slice(0, 10)}. Hand verdicts: \`eval/merge-verdicts.json\`.`,
    '',
    `**Result: ${correct} of ${checked.length} checked merges are correct** (${picked.length} picked).`,
    '',
    `Data: ${counts.books} books, ${counts.merged_books} of them merged from 2+ pages; ${counts.authors} authors, ` +
      `${counts.merged_authors} of them found on 2+ pages, ${counts.rule2} merged by the looser rule 2.`,
    '',
    '## Identity rules',
    '',
    '- **Book**: same main title (lower case, no accents or punctuation, subtitle after ":" or ", or" cut, "The/A/An" dropped) **and** same last word of the first author\'s surname ("Van Dine" → "dine").',
    '- **Author, rule 1**: same name key (surname + given names, either order: "Austen, Jane, 1775-1817" = "Jane Austen"), or a known alias.',
    '- **Author, rule 2 (looser)**: only for two names on the **same book**: same surname, and the other name words fit (equal, or an initial: "M." = "Mikhail"; titles like "Mrs." or "Baroness" ignored). The other spelling is kept as an alias.',
    '',
    'The looser merges are picked first: all rule-2 authors, then books whose titles are written differently.',
    '',
    '## The 20 merges',
    '',
    '| # | Type | Record (one row) | Written on the pages | Rule | Correct? | Note |',
    '|---|---|---|---|---|---|---|',
  ];
  picked.forEach((m, i) => {
    const v = verdicts[m.key];
    const pages = m.pages.map((p) => `${p.site}: [${cell(p.written)}](${p.url})${p.book ? ` (${cell(p.book)})` : ''}`).join('<br>');
    lines.push(`| ${i + 1} | ${m.type} | ${cell(m.record)} | ${pages} | ${cell(m.rule)} | ${v ? (v.correct ? '✅ yes' : '❌ no') : '?'} | ${cell(v?.note)} |`);
  });
  lines.push('', '## Possible missed merges (same main title, different records)', '');
  lines.push('These were **not** merged. Most are correct to keep apart (different books with the same title); the notes say which.', '');
  lines.push('| Main title | Records (author key: sites) | Note |', '|---|---|---|');
  for (const m of missed) {
    const recs = m.records.map((r) => `${r.author_key || '(no author)'}: ${r.sites}`).join('<br>');
    lines.push(`| ${cell(m.title_key)} | ${recs} | ${cell(verdicts[`missed:${m.title_key}`]?.note)} |`);
  }
  fs.writeFileSync(OUT, lines.join('\n') + '\n');

  console.log(`Picked ${picked.length} merges (${authors.length} rule-2 authors available, ${books.length} books with different titles).`);
  console.log(`Hand verdicts: ${correct} correct of ${checked.length} checked. Possible missed merges: ${missed.length}.`);
  console.log(`Written to ${path.relative(process.cwd(), OUT)}`);
  await pool.end();
}

// One line per (site, written form): an author on 5 pages of one site is shown once per spelling.
function dedupePages(pages) {
  const seen = new Set();
  return pages.filter((p) => {
    const k = `${p.site}|${p.written}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function spread(pages) {
  const lengths = pages.map((p) => p.written.length);
  return Math.max(...lengths) - Math.min(...lengths);
}

main().catch(async (err) => {
  console.error('Failed:', err.message);
  await pool.end();
  process.exit(1);
});
