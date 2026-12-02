// Special cleaning rules for each website.
//   remove   -> extra junk to throw away on this site (ads, banners, menus written as plain text)
//   cleanup($) -> (optional) junk that a simple selector cannot find, removed with a bit of code
//   title($) -> where the book's title is on this site
//   fields($, pageUrl) -> the site-specific details we pull out (price, author, word count, cover, ...)
// `$` is the page loaded with Cheerio. `pageUrl` is the page's address (to make full picture addresses).
// fields() runs BEFORE any junk is removed, so it can still read things like the breadcrumb menu.

const text = ($el) => $el.text().replace(/\s+/g, ' ').trim();
const toNumber = (s) => {
  const n = Number(String(s).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && String(s).match(/\d/) ? n : undefined;
};
// Turns "../../media/cover.jpg" into "https://books.toscrape.com/media/cover.jpg".
const absoluteUrl = (src, pageUrl) => {
  if (!src || !pageUrl) return undefined;
  try {
    return new URL(src, pageUrl).href;
  } catch {
    return undefined;
  }
};
// Drops empty values so documents only contain fields that really exist.
const compact = (obj) =>
  Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0))
  );

const RULES = {
  standardebooks: {
    remove: [
      '.donation', // "Help us reach 75 new patrons" box: changes every day, it is an ad
      '#more-ebooks', // "More free fiction ebooks" carousel
      '.heading-permalink',
    ],
    title: ($) => text($('h1[property="schema:name"]').first()),
    fields: ($, pageUrl) =>
      compact({
        cover: absoluteUrl($('figure.realistic-ebook img').first().attr('src'), pageUrl),
        author: $('[property="schema:author"] > [property="schema:name"]').map((_, a) => text($(a))).get().join('; '),
        summary: $('meta[property="schema:abstract"]').attr('content'),
        wordCount: toNumber($('meta[property="schema:wordCount"]').attr('content') ?? ''),
        readingEase: toNumber((text($('#reading-ease p').first()).match(/reading ease of ([\d.]+)/) || [])[1] ?? ''),
        subjects: $('ul.tags a').map((_, a) => text($(a))).get(),
        collections: $('[property="schema:isPartOf"]').map((_, a) => text($(a))).get(),
      }),
  },

  onlinebooks: {
    remove: [
      'p[style*="text-align:center"]', // the menus at the bottom ("Home -- Search -- ...")
    ],
    title: ($) => text($('[itemprop="name"]').first()) || text($('h2').first()),
    // The book details are in a 2-column table: "Author:" | "Neil, Edna"
    fields: ($) => {
      const info = {};
      $('div[itemscope] tr').each((_, tr) => {
        const cells = $(tr).find('td');
        if (cells.length < 2) return;
        const label = text(cells.eq(0)).replace(/:$/, '').toLowerCase();
        const value = text(cells.eq(1));
        if (label && value) (info[label] ||= []).push(value);
      });
      return compact({
        author: $('[itemprop="author"]').map((_, a) => text($(a))).get().join('; '),
        note: (info.note || []).join(' '),
        subjects: info.subject || [],
        callNumber: (info['call number'] || [])[0],
        readOnlineAt: $('a[itemprop="url"]').attr('href'),
      });
    },
  },

  books: {
    remove: [
      '.alert-warning', // "This is a demo website" banner
    ],
    // "Products you recently viewed": other books, and the box comes and goes between visits,
    // so keeping it would create fake new versions. Remove its heading and the list after it.
    cleanup: ($) => {
      $('h2')
        .filter((_, h) => /recently viewed/i.test($(h).text()))
        .each((_, h) => {
          const box = $(h).closest('.sub-header').length ? $(h).closest('.sub-header') : $(h);
          box.nextAll('ul').first().remove();
          box.remove();
        });
    },
    title: ($) => text($('.product_main h1').first()),
    fields: ($, pageUrl) => {
      const table = {};
      $('table tr').each((_, tr) => {
        table[text($(tr).find('th'))] = text($(tr).find('td'));
      });
      const stars = { One: 1, Two: 2, Three: 3, Four: 4, Five: 5 };
      const ratingWord = ($('.product_main .star-rating').attr('class') || '').split(' ').pop();
      return compact({
        price: toNumber(text($('.product_main .price_color').first())),
        currency: 'GBP',
        inStock: toNumber((table.Availability || '').match(/\((\d+) available\)/)?.[1] ?? ''),
        rating: stars[ratingWord],
        upc: table.UPC,
        category: text($('ul.breadcrumb li').eq(2)),
        cover: absoluteUrl($('#product_gallery img').first().attr('src'), pageUrl),
      });
    },
  },
};

// Sites without special rules (like the local demo site) use the general rules only.
const DEFAULT_RULES = { remove: [], title: () => '', fields: () => ({}) };

function rulesFor(siteName) {
  return RULES[siteName] || DEFAULT_RULES;
}

module.exports = { rulesFor };
