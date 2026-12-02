// Manage login accounts (stored in the `users` table, passwords scrambled).
//   npm run user -- list
//   npm run user -- add <username> <password> <admin|viewer>   (also changes an existing user)
const pool = require('../src/db');
const { saveUser, listUsers } = require('../src/users');

async function main() {
  const [command, username, password, role] = process.argv.slice(2);
  if (command === 'add') {
    const user = await saveUser(username, password, role);
    console.log(`Saved user "${user.username}" with role ${user.role}`);
  } else if (command === 'list') {
    console.table(await listUsers());
  } else {
    console.log('Usage:\n  npm run user -- list\n  npm run user -- add <username> <password> <admin|viewer>');
  }
  await pool.end();
}

main().catch(async (err) => {
  console.error('Failed:', err.message);
  await pool.end();
  process.exit(1);
});
