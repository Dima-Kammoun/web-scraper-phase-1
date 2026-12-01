// Reads each site's robots.txt ("rules for robots") and answers:
// "Is our scraper allowed to visit this URL?"
const robotsParser = require('robots-parser');
const config = require('./config');

// Parse robots.txt text into rules. Kept separate so tests can use saved text.
function parseRobots(robotsUrl, text) {
  return robotsParser(robotsUrl, text);
}

class RobotsChecker {
  constructor({ userAgent = config.userAgent, fetchText = defaultFetchText } = {}) {
    this.userAgent = userAgent;
    this.fetchText = fetchText;
    this.cache = new Map(); // one robots.txt per website, downloaded only once
  }

  async getRules(url) {
    const origin = new URL(url).origin; // e.g. "https://librivox.org"
    if (!this.cache.has(origin)) {
      const robotsUrl = `${origin}/robots.txt`;
      let text;
      try {
        const { status, body } = await this.fetchText(robotsUrl, this.userAgent);
        if (status >= 200 && status < 300) text = body;
        else if (status >= 400 && status < 500) text = ''; // no robots.txt = everything allowed
        else text = 'User-agent: *\nDisallow: /'; // server error = play safe, allow nothing
      } catch {
        text = 'User-agent: *\nDisallow: /'; // could not reach it = play safe
      }
      this.cache.set(origin, parseRobots(robotsUrl, text));
    }
    return this.cache.get(origin);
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
