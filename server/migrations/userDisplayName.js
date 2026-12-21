import { query, exec, isPostgresDB } from '../db.js';

// A name to show for an account (for example "Vassilis"), next to the login name
export async function addUserDisplayName() {
  if (isPostgresDB()) {
    await exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name VARCHAR(100)');
    return;
  }
  const columns = new Set((await query('PRAGMA table_info(users)')).map((column) => column.name));
  if (!columns.has('display_name')) await exec('ALTER TABLE users ADD COLUMN display_name TEXT');
}
