import { readFileSync } from 'node:fs';
import pg from 'pg';
import { hashPassword } from './crypto.js';

// Sets a new password for someone who is locked out: install.sh runs it inside the API container.
// The email and the password come on stdin, a line each, so they are in no process list. It also
// signs that person out everywhere and ends their tokens.
const [email = '', password = ''] = readFileSync(0, 'utf8').split('\n');
const db = new pg.Client(process.env.DATABASE_URL);
await db.connect();
try {
  const { rows } = await db.query('UPDATE accounts SET password_hash = $1 WHERE email = $2 RETURNING id', [
    await hashPassword(password), email.toLowerCase(),
  ]);
  if (rows[0]) {
    await db.query(`UPDATE tokens SET revoked_at = now() WHERE account_id = $1 AND revoked_at IS NULL`, [rows[0].id]);
  } else {
    console.error(`nobody here has the email ${email}`);
    process.exitCode = 1;
  }
} finally {
  await db.end();
}
