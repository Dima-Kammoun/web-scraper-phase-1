// A "map" of each website: where to start, and which links are worth following.
//   isListing(url)  -> a page that lists books (we follow it to find more books)
//   isDocument(url) -> a book page (later cleaned and saved as a document)
// Any link that is neither is ignored (menus, login, social media, other websites...).

const OBP_AUTHORS = [
  'Austen, Jane, 1775-1817',
  'Dickens, Charles, 1812-1870',
  'Twain, Mark, 1835-1910',
  'Doyle, Arthur Conan, 1859-1930',
  'Wells, H. G. (Herbert George), 1866-1946',
  'Shelley, Mary Wollstonecraft, 1797-1851',
  'Wilde, Oscar, 1854-1900',
  'Brontë, Charlotte, 1816-1855',
];

const SITES = {
  standardebooks: {
    name: 'standardebooks',
    host: 'standardebooks.org',
    startUrls: ['https://standardebooks.org/ebooks'],
    // /ebooks and /ebooks?page=7 (no other options like sorting)
    isListing: (u) => u.pathname === '/ebooks' && [...u.searchParams.keys()].every((k) => k === 'page'),
    // /ebooks/jane-austen/pride-and-prejudice (optionally /translator or /illustrator after it)
    isDocument: (u) =>
      /^\/ebooks\/[^/]+\/[^/]+(\/[^/]+){0,2}$/.test(u.pathname) &&
      !/\/(downloads|text|images|toc)(\/|$)/.test(u.pathname) &&
      u.search === '',
  },

  onlinebooks: {
    name: 'onlinebooks',
    host: 'onlinebooks.library.upenn.edu',
    // Author pages of classic writers (many also appear on Standard Ebooks)
    startUrls: OBP_AUTHORS.map(
      (name) => `https://onlinebooks.library.upenn.edu/webbin/book/lookupname?key=${encodeURIComponent(name)}`
    ),
    isListing: (u) => u.pathname === '/webbin/book/lookupname',
    isDocument: (u) => u.pathname === '/webbin/book/lookupid' && /^olbp\d+$/.test(u.searchParams.get('key') || ''),
  },

  books: {
    name: 'books',
    host: 'books.toscrape.com',
    startUrls: ['https://books.toscrape.com/catalogue/page-1.html'],
    isListing: (u) => /^\/catalogue\/page-\d+\.html$/.test(u.pathname),
    isDocument: (u) => /^\/catalogue\/(?!category\/)[^/]+\/index\.html$/.test(u.pathname),
  },

  // Local fake site (npm run demo-server) used only to demonstrate failures and versioning.
  // Not crawled unless asked for explicitly: npm run crawl -- --sites demo
  demo: {
    name: 'demo',
    host: 'localhost',
    demoOnly: true,
    startUrls: [`http://localhost:${process.env.DEMO_PORT || 4000}/`],
    isListing: (u) => u.pathname === '/',
    isDocument: (u) => u.pathname !== '/' && u.pathname !== '/robots.txt',
  },
};

// The real sites crawled by default.
const DEFAULT_SITES = Object.values(SITES)
  .filter((s) => !s.demoOnly)
  .map((s) => s.name);

// Which of our sites does this URL belong to? (null = not one of ours -> never crawled)
function siteForUrl(url) {
  const host = new URL(url).hostname;
  return Object.values(SITES).find((s) => s.host === host) || null;
}

// Should the crawler add this link to its to-do list?
function shouldFollow(url) {
  const site = siteForUrl(url);
  if (!site) return false; // domain limit: stay on our 3 sites
  const u = new URL(url);
  return site.isListing(u) || site.isDocument(u);
}

function isDocumentUrl(url) {
  const site = siteForUrl(url);
  return !!site && site.isDocument(new URL(url));
}

function isListingUrl(url) {
  const site = siteForUrl(url);
  return !!site && site.isListing(new URL(url));
}

module.exports = { SITES, DEFAULT_SITES, siteForUrl, shouldFollow, isDocumentUrl, isListingUrl };
