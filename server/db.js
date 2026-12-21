import initSqlJs from 'sql.js';
import { Pool } from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_TYPE = process.env.DB_TYPE || 'sqlite';
const DB_FILE = process.env.DB_FILE || 'inventory.db';
const DB_FILE_PATH = path.resolve(DB_FILE);

let db = null;
let isPostgres = false;
let SQL = null;

const dimensionColumns = new Set(['id_inner', 'od', 'width', 'inner_diameter', 'outer_diameter', 'thickness']);

/**
 * Database adapter - supports both SQLite (via sql.js) and PostgreSQL
 */
export async function initializeDatabase() {
  if (DB_TYPE === 'postgres') {
    isPostgres = true;
    const poolConfig = {
      user: process.env.DB_USER || 'inventory_user',
      host: process.env.DB_HOST || 'localhost',
      database: process.env.DB_NAME || 'inventory_db',
      password: process.env.DB_PASSWORD || 'password',
      port: process.env.DB_PORT || 5432,
      connectionTimeoutMillis: 2000,
    };
    if (process.env.NODE_ENV === 'production' && (!process.env.DB_PASSWORD || process.env.DB_PASSWORD === 'password')) {
      console.warn('⚠️  The database password is the well-known default. Set DB_PASSWORD to a strong secret.');
    }
    
    // SSL config: enabled by default with self-signed cert support
    // Disable with DB_SSL=disable or DB_SSL=disabled
    if (process.env.DB_SSL === 'disable' || process.env.DB_SSL === 'disabled') {
      poolConfig.ssl = false;
    } else {
      poolConfig.ssl = { rejectUnauthorized: false };
    }
    
    db = new Pool(poolConfig);
    console.log('📊 Connected to PostgreSQL');
  } else {
    isPostgres = false;
    SQL = await initSqlJs();
    
    // Load existing database or create new one
    if (fs.existsSync(DB_FILE_PATH)) {
      const buffer = fs.readFileSync(DB_FILE_PATH);
      db = new SQL.Database(buffer);
      console.log(`📊 Loaded SQLite database from ${DB_FILE_PATH}`);
    } else {
      db = new SQL.Database();
      console.log(`📊 Created new SQLite database`);
    }
  }
}

export function getDatabase() {
  if (!db) throw new Error('Database not initialized');
  return db;
}

export function isPostgresDB() {
  return isPostgres;
}

/**
 * Save SQLite database to disk
 */
function saveSQLiteDatabase() {
  if (!isPostgres && db) {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_FILE_PATH, buffer);
  }
}

/**
 * Execute a query on either database
 */
export async function query(sql, params = []) {
  if (isPostgres) {
    const result = await db.query(sql, params);
    for (const row of result.rows) {
      for (const column of dimensionColumns) {
        if (typeof row[column] === 'string') {
          const value = Number(row[column]);
          if (!Number.isFinite(value)) throw new Error(`Invalid numeric dimension returned by PostgreSQL: ${column}`);
          row[column] = value;
        }
      }
    }
    return result.rows;
  } else {
    try {
      const results = db.exec(sql, params);
      if (results.length === 0) return [];
      const columns = results[0].columns;
      const values = results[0].values;
      return values.map(row => {
        const obj = {};
        columns.forEach((col, idx) => {
          obj[col] = row[idx];
        });
        return obj;
      });
    } catch (e) {
      console.error('SQLite query error:', sql, params, e);
      throw e;
    }
  }
}

/**
 * Execute a single query and return first row
 */
export async function queryOne(sql, params = []) {
  const results = await query(sql, params);
  return results[0] || null;
}

/**
 * Execute a modification query (INSERT, UPDATE, DELETE)
 */
export async function exec(sql, params = []) {
  if (isPostgres) {
    const result = await db.query(sql, params);
    return result.rows;
  } else {
    try {
      if (params.length > 0) {
        // Use prepared statement for parameterized queries
        const stmt = db.prepare(sql);
        stmt.bind(params);
        stmt.step();
        stmt.free();
      } else {
        // Direct execution for non-parameterized queries
        db.exec(sql);
      }
      saveSQLiteDatabase();
      return { changes: 1 };
    } catch (e) {
      console.error('[exec] SQLite exec error:', e.message);
      console.error('[exec] SQL:', sql);
      console.error('[exec] Params:', params);
      throw e;
    }
  }
}

/**
 * Execute a write with RETURNING and persist SQLite changes.
 */
export async function execReturning(sql, params = []) {
  const rows = await query(sql, params);
  saveSQLiteDatabase();
  return rows;
}

/**
 * Execute multiple statements (for migrations)
 */
export async function execMultiple(statements) {
  if (isPostgres) {
    for (const statement of statements) {
      await db.query(statement);
    }
  } else {
    try {
      statements.forEach(statement => {
        db.exec(statement);
      });
      saveSQLiteDatabase();
    } catch (e) {
      console.error('SQLite migration error:', e);
      throw e;
    }
  }
}

/**
 * Run several statements ({ sql, params }) as one transaction: all of them apply or none do.
 */
// A statement may carry `verify(row)`: it then reads the first row of its result (a SELECT) and, when verify returns
// an Error, the whole transaction is rolled back and that error is thrown. Used for "this must now be zero" checks.
export async function execTransaction(statements) {
  if (isPostgres) {
    const client = await getDatabase().connect();
    try {
      await client.query('BEGIN');
      for (const { sql, params = [], verify } of statements) {
        const result = await client.query(sql, params);
        const failure = verify ? verify(result.rows[0] ?? {}) : null;
        if (failure) throw failure;
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return;
  }
  const database = getDatabase();
  database.exec('BEGIN');
  try {
    for (const { sql, params = [], verify } of statements) {
      const statement = database.prepare(sql);
      try {
        statement.bind(params.map((value) => (value === undefined ? null : value)));
        const hasRow = statement.step();
        const failure = verify ? verify(hasRow ? statement.getAsObject() : {}) : null;
        if (failure) throw failure;
      } finally {
        statement.free();
      }
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
  saveSQLiteDatabase();
}

/**
 * Clear application data without dropping the schema.
 */
export async function clearApplicationData({ preserveLocations = false } = {}) {
  const tables = [
    'entry_values', 'entries', 'category_field_options', 'category_fields',
    'items', 'rc_parts', 'screws', 'nuts', 'bearings', 'washers_bearings',
    'oil_pastes', 'batteries', 'other_items', 'cables', 'containers', 'locations',
    'categories', 'catalog_enums'
  ].filter(table => !preserveLocations || (table !== 'containers' && table !== 'locations'));
  const database = getDatabase();
  if (isPostgres) {
    await database.query(`TRUNCATE TABLE ${tables.join(', ')}`);
  } else {
    database.exec('BEGIN');
    try {
      for (const table of tables) {
        database.exec(`DELETE FROM ${table}`);
      }
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      console.error('Failed to clear application data:', error);
      throw error;
    }
    saveSQLiteDatabase();
  }
}

/**
 * Read every row of the given tables.
 */
export async function dumpTables(tables) {
  const data = {};
  for (const table of tables) {
    const rows = await query(`SELECT * FROM ${table}`);
    // PostgreSQL parses TIMESTAMP columns as local time; writing them back the same way keeps the stored value unchanged
    data[table] = rows.map(row => Object.fromEntries(
      Object.entries(row).map(([column, value]) => [column, value instanceof Date ? localTimestamp(value) : (Buffer.isBuffer(value) || value instanceof Uint8Array) ? encodeBinary(value) : value])
    ));
  }
  return data;
}

function localTimestamp(date) {
  const pad = (value, length = 2) => String(value).padStart(length, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

// Binary columns (photos) travel through the JSON backup as { "$base64": "..." }
function encodeBinary(value) {
  return { $base64: Buffer.from(value).toString('base64') };
}

function isEncodedBinary(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === 1 && typeof value.$base64 === 'string';
}

function toParameter(value) {
  if (value === undefined || value === null) return null;
  if (isEncodedBinary(value)) return Buffer.from(value.$base64, 'base64');
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return value;
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'boolean' && !isPostgres) return value ? 1 : 0;
  return value;
}

function insertStatement(table, columns) {
  const placeholders = columns.map((_, index) => isPostgres ? `$${index + 1}` : '?');
  return `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders.join(', ')})`;
}

/**
 * Replace the contents of the given tables (listed parents first) in a single transaction.
 * Columns in `data` that the table does not have are ignored. Nothing changes if anything fails.
 */
export async function restoreTables(tables, data) {
  if (isPostgres) {
    const client = await getDatabase().connect();
    try {
      await client.query('BEGIN');
      for (const table of [...tables].reverse()) {
        await client.query(`DELETE FROM ${table}`);
      }
      for (const table of tables) {
        const { rows: columnRows } = await client.query(
          'SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1',
          [table]
        );
        const known = new Set(columnRows.map(row => row.column_name));
        for (const row of data[table]) {
          const columns = Object.keys(row).filter(column => known.has(column));
          if (columns.length === 0) continue;
          await client.query(insertStatement(table, columns), columns.map(column => toParameter(row[column])));
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  const database = getDatabase();
  database.exec('BEGIN');
  try {
    for (const table of [...tables].reverse()) {
      database.exec(`DELETE FROM ${table}`);
    }
    for (const table of tables) {
      const known = new Set(database.exec(`PRAGMA table_info(${table})`)[0]?.values.map(column => column[1]));
      for (const row of data[table]) {
        const columns = Object.keys(row).filter(column => known.has(column));
        if (columns.length === 0) continue;
        const statement = database.prepare(insertStatement(table, columns));
        try {
          statement.bind(columns.map(column => toParameter(row[column])));
          statement.step();
        } finally {
          statement.free();
        }
      }
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
  saveSQLiteDatabase();
}

// An arbitrary number that identifies this app's lock among the advisory locks of a PostgreSQL server
const DATABASE_LOCK_KEY = 7301500;

/**
 * Run a task while holding a lock shared by every server that uses this database, so that checks made by one
 * server cannot go stale because another one writes in between. SQLite has a single server, so there it just runs.
 */
export async function withDatabaseLock(task) {
  if (!isPostgres) return task();
  const client = await db.connect();
  let unlocked = false;
  try {
    await client.query('SELECT pg_advisory_lock($1)', [DATABASE_LOCK_KEY]);
    try {
      return await task();
    } finally {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [DATABASE_LOCK_KEY]);
        unlocked = true;
      } catch { /* the connection is dropped below, which releases the lock */ }
    }
  } finally {
    // A connection that could not unlock is destroyed instead of going back to the pool still holding the lock
    client.release(unlocked ? undefined : true);
  }
}

/**
 * Close database connection
 */
export async function closeDatabase() {
  if (isPostgres) {
    await db.end();
  } else if (db) {
    saveSQLiteDatabase();
    db.close();
    db = null;
  }
}
