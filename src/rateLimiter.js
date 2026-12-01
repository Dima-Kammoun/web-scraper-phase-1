// Politeness: waits so that we never visit the same website more often
// than once every `delayMs` milliseconds. Different websites don't wait for each other.
//
// Kept behind a tiny interface (`wait(url, delayMs)`) so it can later be swapped
// for a shared limiter (e.g. in Redis) when several workers run at once.

class RateLimiter {
  constructor({ defaultDelayMs = 1000, now = Date.now, sleep = defaultSleep } = {}) {
    this.defaultDelayMs = defaultDelayMs;
    this.now = now;
    this.sleep = sleep;
    this.lastVisit = new Map(); // host -> time of the last request
  }

  async wait(url, delayMs = this.defaultDelayMs) {
    const host = new URL(url).host;
    const last = this.lastVisit.get(host);
    if (last !== undefined) {
      const waitMs = last + delayMs - this.now();
      if (waitMs > 0) await this.sleep(waitMs);
    }
    this.lastVisit.set(host, this.now());
  }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = { RateLimiter, sleep: defaultSleep };
