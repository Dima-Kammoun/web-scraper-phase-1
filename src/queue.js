// The job queue: a waiting line for tasks ("jobs") that the worker does one by one.
// We use pg-boss: it keeps the waiting line inside our own PostgreSQL database
// (in its own "pgboss" schema), so a crash never loses a job and nothing new is installed.
//
// Rules for every job (the same idea as the Phase 1 crawler retries):
//   - try up to JOB_MAX_ATTEMPTS times (default 3)
//   - wait longer before each new try: about 2 s, then 4 s, then 8 s ... ("backoff")
//   - after the last failed try, the job is moved to the "failed-jobs" queue
//     (our "dead-letter queue" = a box of failed tasks we can look at later)
const { PgBoss } = require('pg-boss');
const config = require('./config');

// The box where jobs go after their last failed try.
const FAILED_JOBS = 'failed-jobs';

// Every kind of job the worker knows (what each one does is in src/jobs.js).
//   hello       -> practice job (step 2)
//   chunk-document -> a page has a new version: cut it again, switch off its old pieces
//   embed-chunk -> make the meaning fingerprint of one piece and store it in Qdrant
//   embed-query -> make the meaning fingerprint of a user's question (for search)
//   answer-question -> the AI writes an answer from numbered sources (for POST /ask)
// Each kind has its own waiting line, so a question never waits behind thousands of pieces.
//   extract-document -> Track 2: read the book facts of one page into the 5 tables (src/entityStore.js)
//   extract-llm     -> Track 2: the AI reads where/when the story happens from the description
const QUEUES = ['hello', 'chunk-document', 'embed-chunk', 'embed-query', 'answer-question', 'extract-document', 'extract-llm'];

// The retry rules, read from .env (see .env.example).
const queueRules = {
  retryLimit: config.jobMaxAttempts - 1, // pg-boss counts RE-tries: 3 attempts = 1 try + 2 retries
  retryDelay: config.jobRetryDelaySeconds, // first wait before trying again
  retryBackoff: true, // ...and the wait doubles each time
  retryDelayMax: 300, // never wait more than 5 minutes
  deadLetter: FAILED_JOBS,
};

let boss = null;

// Connects to the queue (only once per program) and makes sure all queues exist.
async function getQueue() {
  if (boss) return boss;
  boss = new PgBoss({ connectionString: config.databaseUrl });
  boss.on('error', (err) => console.error('[queue] error:', err.message));
  await boss.start(); // the first time, this creates pg-boss's own tables

  // The box of failed jobs must exist before the queues that send jobs to it.
  await boss.createQueue(FAILED_JOBS);
  for (const name of QUEUES) {
    await boss.createQueue(name, queueRules);
    await boss.updateQueue(name, queueRules); // also applies changed .env rules to an existing queue
  }
  return boss;
}

// Puts one job in a waiting line. Returns the job id.
async function addJob(name, data) {
  const q = await getQueue();
  return q.send(name, data);
}

// Puts many jobs in a waiting line at once (much faster than one by one).
async function addJobs(name, dataList) {
  const q = await getQueue();
  for (let i = 0; i < dataList.length; i += 1000) {
    await q.insert(name, dataList.slice(i, i + 1000).map((data) => ({ data })));
  }
  return dataList.length;
}

// Puts one job in the line and WAITS for the worker to finish it, then returns its result.
// Used by the API: AI work must run on the worker, never inside the API itself,
// so the API asks the worker and waits (checking every 100 ms, at most `timeoutMs`).
// If a try fails, the queue retries it as usual; we only give up when it is finally failed.
async function runJobAndWait(name, data, { timeoutMs = 60000 } = {}) {
  const q = await getQueue();
  const id = await q.send(name, data);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const [job] = await q.findJobs(name, { id });
    if (job && job.state === 'completed') return job.output;
    if (job && (job.state === 'failed' || job.state === 'cancelled')) {
      const err = new Error(
        `The worker could not do "${name}": ${JSON.stringify(job.output).slice(0, 200)}. ` +
          'Is Ollama running with both models? See "Running Phase 2" in the README.'
      );
      err.status = 503; // a service we need is not available right now
      throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const err = new Error(`No answer from the worker for "${name}" after ${timeoutMs / 1000} s. Is "npm run worker" running?`);
  err.status = 503;
  throw err;
}

async function closeQueue() {
  if (boss) await boss.stop({ graceful: true });
  boss = null;
}

module.exports = { getQueue, addJob, addJobs, runJobAndWait, closeQueue, QUEUES, FAILED_JOBS };
