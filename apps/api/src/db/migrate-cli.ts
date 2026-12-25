import pg from 'pg';
import { migrate, migrationsDir } from './migrate.js';

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://trace:trace@localhost:5432/trace',
});
try {
  const applied = await migrate(pool, migrationsDir());
  console.log(applied.length ? `applied: ${applied.join(', ')}` : 'database is up to date');
} finally {
  await pool.end();
}
