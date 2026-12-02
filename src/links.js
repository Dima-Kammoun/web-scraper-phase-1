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
    // The link's words. A link that is only a picture has no words: use the picture's
    // description (alt) or the link's title instead, e.g. "A Light in the Attic".
    const text = (
      $(el).text().trim() ||
      $(el).find('img[alt]').first().attr('alt') ||
      $(el).attr('title') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    const key = url + '|' + text;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ url, text });
  });
  return links;
}

module.exports = { extractLinks };
