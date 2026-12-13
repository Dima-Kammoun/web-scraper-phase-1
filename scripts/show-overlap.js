// Shows the books that are on more than one site.
//   npm run overlap
// Standard Ebooks and The Online Books Page: same main title AND same author surname.
// Books to Scrape has no authors, so there we can only compare the title.
const pool = require('../src/db');
const { normalizeTitle, surname } = require('../src/normalize');

async function main() {
  const { rows } = await pool.query(
    `SELECT site, title, url, coalesce(fields->>'author', '') AS author
     FROM documents WHERE site IN ('standardebooks', 'onlinebooks', 'books') AND NOT removed`
  );
  const bySite = (site) => rows.filter((r) => r.site === site);

  // Index the other sites by tidied title, for quick lookups.
  const index = (docs) => {
    const map = new Map();
    for (const d of docs) {
      const key = normalizeTitle(d.title);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(d);
    }
    return map;
  };
  const online = index(bySite('onlinebooks'));
  const shop = index(bySite('books'));

  const both = [];
  for (const se of bySite('standardebooks')) {
    const key = normalizeTitle(se.title);
    const family = surname(se.author.split(';')[0]);
    // Same title AND same author surname, so "Emma" by Austen does not match another "Emma".
    const ob = (online.get(key) || []).find((d) => d.author.split(';').some((a) => surname(a) === family));
    const bk = (shop.get(key) || [])[0];
    if (ob || bk) both.push({ title: se.title, author: se.author, se, ob, bk });
  }

  both.sort((a, b) => a.author.localeCompare(b.author));
  for (const b of both) {
    console.log(`\n${b.title} — ${b.author}`);
    console.log(`   Standard Ebooks:       ${b.se.url}`);
    if (b.ob) console.log(`   The Online Books Page: ${b.ob.url}`);
    if (b.bk) console.log(`   Books to Scrape:       ${b.bk.url}  (title match only)`);
  }
  console.log(`\nBooks on Standard Ebooks AND another site: ${both.length}`);
  console.log(`   ... also on The Online Books Page: ${both.filter((b) => b.ob).length}`);
  console.log(`   ... also on Books to Scrape:       ${both.filter((b) => b.bk).length}`);
  await pool.end();
}

main().catch(async (err) => {
  console.error('Could not compare the sites:', err.message);
  await pool.end();
  process.exit(1);
});
