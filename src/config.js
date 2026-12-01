// Reads settings from the .env file into process.env, then exports them.
// Every other file gets its settings from here, never hard-coded.
require('dotenv').config();

module.exports = {
  databaseUrl: process.env.DATABASE_URL,
};
