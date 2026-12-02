// A "map" of each website: where to start, and which links are worth following.
//   isListing(url)  -> a page that lists books (we follow it to find more books)
//   isDocument(url) -> a book page (later cleaned and saved as a document)
// Any link that is neither is ignored (menus, login, social media, other websites...).

const SITES = {
  standardebooks: {
    name: 'standardebooks',
    label: 'Standard Ebooks',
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
    label: 'The Online Books Page',
    host: 'onlinebooks.library.upenn.edu',
    // The list of ALL books by title: 25 books per page and a "next>" link at the bottom.
    // It goes on for thousands of pages -> this is our "pagination with 150+ pages" site.
    startUrls: ['https://onlinebooks.library.upenn.edu/webbin/book/browse?type=title&key=A&c=c'],
    isListing: (u) => {
      const p = u.searchParams;
      return (
        u.pathname === '/webbin/book/browse' &&
        p.get('type') === 'title' &&
        p.get('c') === 'c' &&
        (p.has('index') || p.get('key') === 'A') // the "next>" pages (not the A-Z letter jumps)
      );
    },
    isDocument: (u) => u.pathname === '/webbin/book/lookupid' && /^olbp\d+$/.test(u.searchParams.get('key') || ''),
    // Each list page links to 25 books. Taking only 1 book per list page lets us walk
    // 150+ list pages and still collect 150 books in about 25 minutes (5 seconds per page).
    maxDocsPerListing: 1,
  },

  books: {
    name: 'books',
    label: 'Books to Scrape',
    host: 'books.toscrape.com',
    startUrls: ['https://books.toscrape.com/catalogue/page-1.html'],
    isListing: (u) => /^\/catalogue\/page-\d+\.html$/.test(u.pathname),
    isDocument: (u) => /^\/catalogue\/(?!category\/)[^/]+\/index\.html$/.test(u.pathname),
  },

  // Local fake site (npm run demo-server) used only to demonstrate failures and versioning.
  // Not crawled unless asked for explicitly: npm run crawl -- --sites demo
  demo: {
    name: 'demo',
    label: 'Demo site (local)',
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
