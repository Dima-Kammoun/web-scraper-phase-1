// Retrying failed requests with "exponential backoff":
// wait 1s, then 2s, then 4s... between tries. If the site sends a Retry-After
// header ("come back in N seconds"), we wait that long instead.
const { sleep: realSleep } = require('./rateLimiter');

// Status codes that mean "temporary problem, try again later".
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

class FetchFailedError extends Error {
  constructor(message, attempts) {
    super(message);
    this.attempts = attempts;
  }
}

// Retry-After can be a number of seconds ("10") or a date. Returns milliseconds, or null.
function parseRetryAfter(value, now = Date.now()) {
  if (!value) return null;
  if (/^\d+$/.test(value.trim())) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

// Wait before try number `attempt` (2, 3, ...): 1s, 2s, 4s... capped at maxDelayMs.
function backoffDelay(attempt, baseDelayMs, maxDelayMs) {
  return Math.min(baseDelayMs * 2 ** (attempt - 2), maxDelayMs);
}

async function fetchWithRetry(
  url,
  fetchPage,
  { maxAttempts = 3, baseDelayMs = 1000, maxDelayMs = 60000, sleep = realSleep, onRetry = () => {} } = {}
) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let retryAfterMs = null;
    try {
      const res = await fetchPage(url);
      if (!RETRYABLE_STATUS.has(res.status)) return { ...res, attempts: attempt }; // success (or a final answer like 404)
      lastError = `HTTP ${res.status}`;
      retryAfterMs = parseRetryAfter(res.retryAfter);
    } catch (err) {
      // timeout or connection error (no answer at all)
      lastError = err.name === 'TimeoutError' ? 'Timeout' : `Connection error: ${err.cause?.code || err.message}`;
    }
    if (attempt < maxAttempts) {
      const waitMs = retryAfterMs != null ? Math.min(retryAfterMs, maxDelayMs) : backoffDelay(attempt + 1, baseDelayMs, maxDelayMs);
      onRetry({ attempt, error: lastError, waitMs });
      await sleep(waitMs);
    }
  }
  throw new FetchFailedError(lastError, maxAttempts);
}

module.exports = { fetchWithRetry, parseRetryAfter, backoffDelay, FetchFailedError, RETRYABLE_STATUS };
