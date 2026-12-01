// Turns any URL into one standard ("normalized") form,
// so the same page is never stored or visited twice.

const TRACKING_PARAMS = /^(utm_\w+|fbclid|gclid|ref)$/i;

// href: the link as written on the page (may be relative, like "../page-2.html")
// base: the page where we found the link (used to resolve relative links)
// Returns the clean URL as text, or null if it is not a normal web page link.
function normalizeUrl(href, base) {
  let url;
  try {
    url = new URL(href, base); // also turns "../page-2.html" into a full address
  } catch {
    return null; // not a valid address at all
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null; // mailto:, javascript:, ...

  url.hash = ''; // "#top" only scrolls the page; same page
  url.hostname = url.hostname.toLowerCase();
  if ((url.protocol === 'https:' && url.port === '443') || (url.protocol === 'http:' && url.port === '80')) {
    url.port = ''; // default ports are implied
  }

  // Remove tracking parameters and sort the rest, so ?b=2&a=1 equals ?a=1&b=2
  const params = [...url.searchParams.entries()]
    .filter(([key]) => !TRACKING_PARAMS.test(key))
    .sort(([a], [b]) => a.localeCompare(b));
  url.search = new URLSearchParams(params).toString();

  return url.toString();
}

module.exports = { normalizeUrl };
