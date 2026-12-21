import { dumpTables, isPostgresDB, restoreTables } from '../db.js';
import { ensureCopiedMarker, migrateBuiltInCategories } from '../migrations/builtinCategories.js';
import { ensureNameFields } from '../migrations/nameFields.js';
import { ensureContainerTypes } from '../migrations/containerTypes.js';

const BACKUP_FORMAT = 'inventory-backup';
const BACKUP_VERSION = 5;
// Release of the app that wrote the backup (set at image build time), so a later release can tell which structure it holds
const appVersion = () => process.env.APP_VERSION || 'dev';
// Version 1 backups (made before location photos existed) can still be restored
const SUPPORTED_BACKUP_VERSIONS = [1, 2, 3, 4, 5];

// Parents first, so rows can be inserted in this order and deleted in reverse
export const BACKUP_TABLES = [
  'categories', 'locations', 'container_types', 'containers', 'category_fields', 'category_field_options', 'entries', 'entry_values',
  'catalog_enums', 'items', 'rc_parts', 'screws', 'nuts',
  'bearings', 'washers_bearings', 'oil_pastes',   'batteries', 'other_items', 'cables',
  'photos', 'photo_hotspots'
];

// Accounts, their permissions and the access settings. Only part of a backup when asked for, because the file then holds
// every password hash (salted scrypt, never the passwords themselves). Sessions are never included.
// Parents first; sessions are listed only so they are cleared, since nobody stays signed in after accounts are replaced.
export const ACCOUNT_TABLES = ['users', 'user_identities', 'sessions', 'app_settings'];
const ACCOUNT_BACKUP_TABLES = ['users', 'user_identities', 'app_settings'];

const currentDbType = () => (isPostgresDB() ? 'postgres' : 'sqlite');

export class BackupError extends Error {}

export async function createBackup({ includeAccounts = false } = {}) {
  const backup = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    appVersion: appVersion(),
    dbType: currentDbType(),
    createdAt: new Date().toISOString(),
    tables: await dumpTables(BACKUP_TABLES)
  };
  if (includeAccounts) backup.accounts = await dumpTables(ACCOUNT_BACKUP_TABLES);
  return backup;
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
  // Backups made before 2.0 call locations "shelves" and containers "boxes"
  for (const [old, current] of [['shelves', 'locations'], ['boxes', 'containers']]) {
    if (backup.tables[current] === undefined && backup.tables[old] !== undefined) backup.tables[current] = backup.tables[old];
  }
  // Backups taken before container types existed have none: every container becomes a box when restored
  if (backup.tables.container_types === undefined) backup.tables.container_types = [];
  // Backups taken before location photos existed have no photos
  for (const table of ['photos', 'photo_hotspots']) {
    if (backup.tables[table] === undefined) backup.tables[table] = [];
  }
  // Backups taken before user-defined categories existed (1.x) do not have these tables at all. An empty list is not the
  // same: a newer backup of an inventory whose categories and items were all deleted must not get old items back.
  const structureTables = ['category_fields', 'category_field_options', 'entries', 'entry_values'];
  const legacy = structureTables.some((table) => backup.tables[table] === undefined);
  for (const table of structureTables) {
    if (backup.tables[table] === undefined) backup.tables[table] = [];
  }
  for (const table of BACKUP_TABLES) {
    const rows = backup.tables[table];
    if (!Array.isArray(rows) || rows.some(row => typeof row !== 'object' || row === null || Array.isArray(row))) {
      throw new BackupError(`The backup is missing valid data for "${table}".`);
    }
  }
  Object.defineProperty(backup, 'legacy', { value: legacy, enumerable: false });
  return backup;
}

// Called before anything is changed, so a bad accounts section can never leave the data half restored
export function checkAccounts(backup) {
  const accounts = backup.accounts;
  if (!accounts) throw new BackupError('This backup does not contain accounts. Download it with "Include accounts" ticked.');
  for (const table of ACCOUNT_BACKUP_TABLES) {
    if (!Array.isArray(accounts[table]) || accounts[table].some(row => typeof row !== 'object' || row === null || Array.isArray(row))) {
      throw new BackupError(`The backup is missing valid account data for "${table}".`);
    }
  }
  const canAdminister = accounts.users.some(user => user.role === 'admin' && !Number(user.disabled) && user.password_hash);
  if (!canAdminister) throw new BackupError('The accounts in this backup have no active administrator with a password, so restoring them would lock everybody out.');
  return accounts;
}

export async function restoreBackup(backup, { includeAccounts = false } = {}) {
  const accounts = includeAccounts ? checkAccounts(backup) : null;
  await restoreTables(BACKUP_TABLES, backup.tables);
  if (accounts) await restoreTables(ACCOUNT_TABLES, { ...accounts, sessions: [] });
  // A backup from 1.x has no categories of its own: build the built-in ones and their entries from the old tables.
  // Any other backup already holds its entries; mark them as copied so the old tables are never copied over them again.
  if (backup.legacy) await migrateBuiltInCategories({ force: true });
  else await ensureCopiedMarker();
  // Backups from before the Name field existed get one for each category
  await ensureNameFields();
  // Backups from before container types existed get the Boxes type
  await ensureContainerTypes();
  return Object.fromEntries(BACKUP_TABLES.map(table => [table, backup.tables[table].length]));
}
