// Reads each site's robots.txt ("rules for robots") and answers:
// "Is our scraper allowed to visit this URL?"
const robotsParser = require('robots-parser');
const config = require('./config');
const { fetchWithRetry } = require('./retry');

const DENY_ALL = 'User-agent: *\nDisallow: /';

// Parse robots.txt text into rules. Kept separate so tests can use saved text.
function parseRobots(robotsUrl, text) {
  return robotsParser(robotsUrl, text);
}

class RobotsChecker {
  constructor({
    userAgent = config.userAgent,
    fetchText = defaultFetchText,
    retryOptions = {}, // passed to fetchWithRetry (tests use a fake sleep)
    failureTtlMs = 60 * 1000, // a robots.txt we could NOT read is tried again after 1 minute
    now = Date.now,
  } = {}) {
    this.userAgent = userAgent;
    this.fetchText = fetchText;
    this.retryOptions = retryOptions;
    this.failureTtlMs = failureTtlMs;
    this.now = now;
    this.cache = new Map(); // origin -> { rules, expiresAt }: a good robots.txt is downloaded once per site
  }

  async getRules(url) {
    const origin = new URL(url).origin; // e.g. "https://standardebooks.org"
    const cached = this.cache.get(origin);
    if (cached && (cached.expiresAt === null || cached.expiresAt > this.now())) return cached.rules;

    const robotsUrl = `${origin}/robots.txt`;
    let text;
    let failed = false;
    try {
      // Same retries as normal pages: a short network hiccup must not block a whole site.
      const { status, body } = await fetchWithRetry(
        robotsUrl,
        (u) => this.fetchText(u, this.userAgent),
        this.retryOptions
      );
      if (status >= 200 && status < 300) text = body;
      else if (status >= 400 && status < 500) text = ''; // no robots.txt = everything allowed
      else failed = true;
    } catch {
      failed = true; // still unreachable after all retries
    }
    if (failed) text = DENY_ALL; // play safe: allow nothing... for now
    const rules = parseRobots(robotsUrl, text);
    // A failure is only remembered for a short time, so the site gets another chance soon.
    this.cache.set(origin, { rules, expiresAt: failed ? this.now() + this.failureTtlMs : null });
    return rules;
  }

  async isAllowed(url) {
    const rules = await this.getRules(url);
    return rules.isAllowed(url, this.userAgent) !== false;
  }

  // Some sites ask for a minimum wait between requests ("Crawl-delay").
  async crawlDelaySeconds(url) {
    const rules = await this.getRules(url);
    return rules.getCrawlDelay(this.userAgent) || 0;
  }
}

async function defaultFetchText(url, userAgent) {
  const res = await fetch(url, { headers: { 'User-Agent': userAgent } });
  return { status: res.status, body: await res.text() };
}

module.exports = { RobotsChecker, parseRobots };
