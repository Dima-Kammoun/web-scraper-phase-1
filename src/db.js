// One shared connection to PostgreSQL that every file can use.
const { Pool } = require('pg');
const config = require('./config');

const pool = new Pool({ connectionString: config.databaseUrl });

module.exports = pool;
