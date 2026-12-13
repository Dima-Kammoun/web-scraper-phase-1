// Track 2: shows what is in the 5 tables, and one book with all its facts and their proof.
//   npm run entities                       -> counts + "Pride and Prejudice"
//   npm run entities -- "The Time Machine" -> counts + that book
const fs = require('fs');
const pool = require('../src/db');
const { LOG_FILE } = require('../src/extractLlm');

async function main() {
  const title = process.argv[2] || 'Pride and Prejudice';
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0];

  const c = await one(`SELECT
    (SELECT COUNT(*) FROM book)::int AS books,
    (SELECT COUNT(*) FROM author)::int AS authors,
    (SELECT COUNT(*) FROM book_author)::int AS book_authors,
    (SELECT COUNT(*) FROM book_subject)::int AS book_subjects,
    (SELECT COUNT(*) FROM book_source)::int AS book_sources,
    (SELECT COUNT(*) FROM (SELECT book_id FROM book_source GROUP BY book_id HAVING COUNT(DISTINCT site) > 1) x)::int AS multi_site,
    (SELECT COUNT(*) FROM book_subject WHERE method = 'llm')::int AS llm_facts`);
  const rejected = fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  console.log('Track 2 tables:');
  console.table({
    book: c.books,
    author: c.authors,
    book_author: c.book_authors,
    book_subject: c.book_subjects,
    book_source: c.book_sources,
  });
  console.log(`Books found on 2+ sites (merged into one record): ${c.multi_site}`);
  console.log(`Facts read by the AI (place/period): ${c.llm_facts} saved, ${rejected} answer(s) rejected (see logs/llm-rejected.jsonl)\n`);

  const book = await one(`SELECT * FROM book WHERE title ILIKE $1 ORDER BY id LIMIT 1`, [title]);
  if (!book) {
    console.log(`No book called "${title}".`);
  } else {
    console.log(`📖 ${book.title}  (book id ${book.id})`);
    const authors = await pool.query(
      `SELECT a.name, a.birth_year, a.death_year, ba.supporting_text, ba.source_url, ba.version
       FROM book_author ba JOIN author a ON a.id = ba.author_id WHERE ba.book_id = $1 ORDER BY ba.id`,
      [book.id]
    );
    for (const a of authors.rows) {
      const years = a.birth_year || a.death_year ? ` (${a.birth_year ?? '?'}–${a.death_year ?? '?'})` : '';
      console.log(`  ✍️  ${a.name}${years}   proof: "${a.supporting_text}"  ← ${a.source_url} v${a.version}`);
    }
    const sources = await pool.query(`SELECT * FROM book_source WHERE book_id = $1 ORDER BY site`, [book.id]);
    for (const s of sources.rows) {
      const facts = [
        s.word_count && `${s.word_count} words`,
        s.reading_ease && `reading ease ${s.reading_ease}`,
        s.call_number && `call number ${s.call_number}`,
        s.price && `${s.price} ${s.currency}`,
        s.rating && `${s.rating}/5 stars`,
        s.in_stock !== null && `${s.in_stock} in stock`,
      ].filter(Boolean);
      console.log(`  🌐 ${s.site}: ${facts.join(', ') || '-'}   ← ${s.source_url} v${s.version}`);
    }
    const subjects = await pool.query(
      `SELECT kind, name, method, supporting_text FROM book_subject WHERE book_id = $1 ORDER BY kind DESC, name`,
      [book.id]
    );
    for (const s of subjects.rows) {
      const proof = s.method === 'llm' ? `  (AI, from: "${s.supporting_text.slice(0, 70)}...")` : '';
      console.log(`  🏷️  ${s.kind}: ${s.name}${proof}`);
    }
  }
  await pool.end();
}

main().catch(async (err) => {
  console.error('Failed:', err.message);
  await pool.end();
  process.exit(1);
});
