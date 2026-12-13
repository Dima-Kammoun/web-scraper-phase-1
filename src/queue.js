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

// Every kind of job the worker knows. Phase 2 adds more here (chunk a page, embed a chunk, ...).
const QUEUES = ['hello'];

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

async function closeQueue() {
  if (boss) await boss.stop({ graceful: true });
  boss = null;
}

module.exports = { getQueue, addJob, closeQueue, QUEUES, FAILED_JOBS };
