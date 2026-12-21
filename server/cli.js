import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { initializeDatabase, closeDatabase, isPostgresDB, withDatabaseLock } from './db.js';
import { runMigrations } from './migrations/run.js';
import { migrateBuiltInCategories } from './migrations/builtinCategories.js';
import { BackupError, createBackup, parseBackup, restoreBackup } from './utils/backup.js';
import { dropAllTables, listTables } from './utils/dbAdmin.js';
import { mergeBackup } from './utils/mergeBackup.js';

export const USAGE = `Usage: npm run cli -- <command> [options]

  status                          database type, tables and row counts
  migrate [--force]               create/upgrade the schema; --force also copies old 1.x items that have no entry yet
  backup <file> [--accounts]      write a backup file (--accounts adds users and settings)
  restore <file> --force [--accounts]
                                  replace ALL data with a backup (1.x backups too)
  merge <file> [--dry-run]        add a backup's categories, fields and items to the current data; nothing is removed
  cleanup --force --this-is-destructive
                                  drop EVERY table (old 1.x tables and accounts too); without both flags it only lists them
`;

// Make sure the schema exists before a command reads or writes data
async function prepare() {
  await runMigrations();
}

const commands = {
  async status({ out }) {
    const tables = await listTables();
    out(`Database: ${isPostgresDB() ? 'PostgreSQL' : 'SQLite'}   Version: ${process.env.APP_VERSION || 'dev'}`);
    if (tables.length === 0) out('No tables (empty database).');
    for (const table of tables) out(`  ${table.name.padEnd(28)} ${table.rows}`);
  },

  async migrate({ flags, out }) {
    await prepare();
    if (flags.has('--force')) {
      const summary = await withDatabaseLock(() => migrateBuiltInCategories({ force: true }));
      out(`Old 1.x items copied: ${JSON.stringify(summary ?? {})}`);
    }
    out('Migrations are up to date.');
  },

  async backup({ positional, flags, out }) {
    const file = positional[0];
    if (!file) throw new BackupError('Give the file to write: backup <file>');
    await prepare();
    const backup = await createBackup({ includeAccounts: flags.has('--accounts') });
    fs.writeFileSync(path.resolve(file), JSON.stringify(backup));
    out(`Backup written to ${file} (${Object.values(backup.tables).reduce((sum, rows) => sum + rows.length, 0)} rows).`);
  },

  async restore({ positional, flags, out }) {
    const file = positional[0];
    if (!file) throw new BackupError('Give the backup to restore: restore <file> --force');
    if (!flags.has('--force')) throw new BackupError('Restore replaces ALL data. Run it again with --force to confirm.');
    const backup = parseBackup(fs.readFileSync(path.resolve(file)));
    await prepare();
    const restored = await withDatabaseLock(() => restoreBackup(backup, { includeAccounts: flags.has('--accounts') }));
    out('Backup restored:');
    for (const [table, count] of Object.entries(restored)) if (count > 0) out(`  ${table.padEnd(28)} ${count}`);
  },

  async merge({ positional, flags, out }) {
    const file = positional[0];
    if (!file) throw new BackupError('Give the backup to merge: merge <file> [--dry-run]');
    const backup = parseBackup(fs.readFileSync(path.resolve(file)));
    await prepare();
    const dryRun = flags.has('--dry-run');
    const summary = await withDatabaseLock(() => mergeBackup(backup, { dryRun }));
    out(dryRun ? 'Dry run, nothing was changed. Would add:' : 'Merged. Added:');
    for (const [name, count] of Object.entries(summary)) out(`  ${name.padEnd(16)} ${count}`);
  },

  async cleanup({ flags, out }) {
    const tables = await listTables();
    for (const table of tables) out(`  ${table.name.padEnd(28)} ${table.rows}`);
    if (!(flags.has('--force') && flags.has('--this-is-destructive'))) {
      out(`\nNothing was dropped. These ${tables.length} tables would be deleted with all their data. Add --force --this-is-destructive to do it.`);
      return;
    }
    await withDatabaseLock(() => dropAllTables());
    out(`\nDropped ${tables.length} tables. The next start of the server (or "migrate") creates an empty schema.`);
  }
};

export async function runCli(argv, { out = console.log } = {}) {
  const [name, ...rest] = argv;
  if (!name || !Object.hasOwn(commands, name)) {
    out(USAGE);
    return name ? 1 : 0;
  }
  const flags = new Set(rest.filter((arg) => arg.startsWith('--')));
  const positional = rest.filter((arg) => !arg.startsWith('--'));
  try {
    await commands[name]({ flags, positional, out });
    return 0;
  } catch (error) {
    out(`Error: ${error.message}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  dotenv.config();
  await initializeDatabase();
  const code = await runCli(process.argv.slice(2));
  await closeDatabase();
  process.exit(code);
}
