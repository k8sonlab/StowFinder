import { dumpTables, isPostgresDB, restoreTables } from '../db.js';

const BACKUP_FORMAT = 'inventory-backup';
const BACKUP_VERSION = 2;
// Version 1 backups (made before location photos existed) can still be restored
const SUPPORTED_BACKUP_VERSIONS = [1, 2];

// Parents first, so rows can be inserted in this order and deleted in reverse
export const BACKUP_TABLES = [
  'categories', 'shelves', 'boxes', 'catalog_enums', 'items', 'rc_parts', 'screws', 'nuts',
  'bearings', 'washers_bearings', 'oil_pastes',   'batteries', 'other_items', 'cables',
  'photos', 'photo_hotspots'
];

const currentDbType = () => (isPostgresDB() ? 'postgres' : 'sqlite');

export class BackupError extends Error {}

export async function createBackup() {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    dbType: currentDbType(),
    createdAt: new Date().toISOString(),
    tables: await dumpTables(BACKUP_TABLES)
  };
}

export function parseBackup(buffer) {
  let backup;
  try {
    backup = JSON.parse(Buffer.from(buffer).toString('utf8'));
  } catch {
    throw new BackupError('This file is not a valid inventory backup.');
  }
  if (backup?.format !== BACKUP_FORMAT || typeof backup.tables !== 'object' || backup.tables === null) {
    throw new BackupError('This file is not a valid inventory backup.');
  }
  if (!SUPPORTED_BACKUP_VERSIONS.includes(backup.version)) {
    throw new BackupError('This backup was made by an unsupported version of the app.');
  }
  if (backup.dbType !== currentDbType()) {
    throw new BackupError(`This backup was made from a ${backup.dbType} database and cannot be restored into ${currentDbType()}.`);
  }
  // Every table must be present so that a partial file can never wipe data it does not replace.
  // Backups taken before the cables table existed legitimately have no cables.
  if (backup.tables.cables === undefined) backup.tables.cables = [];
  // Backups taken before location photos existed have no photos
  for (const table of ['photos', 'photo_hotspots']) {
    if (backup.tables[table] === undefined) backup.tables[table] = [];
  }
  for (const table of BACKUP_TABLES) {
    const rows = backup.tables[table];
    if (!Array.isArray(rows) || rows.some(row => typeof row !== 'object' || row === null || Array.isArray(row))) {
      throw new BackupError(`The backup is missing valid data for "${table}".`);
    }
  }
  return backup;
}

export async function restoreBackup(backup) {
  await restoreTables(BACKUP_TABLES, backup.tables);
  return Object.fromEntries(BACKUP_TABLES.map(table => [table, backup.tables[table].length]));
}
