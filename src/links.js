// Finds every link on a page using Cheerio (an HTML reader), not text guessing.
const cheerio = require('cheerio');
const { normalizeUrl } = require('./url');

// Returns [{ url, text }] with clean URLs and no duplicates.
function extractLinks(html, pageUrl) {
  const $ = cheerio.load(html);
  const seen = new Set();
  const links = [];
  $('a[href]').each((_, el) => {
    const url = normalizeUrl($(el).attr('href').trim(), pageUrl);
    if (!url) return;
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    const key = url + '|' + text;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ url, text });
  });
  return links;
}

module.exports = { extractLinks };
