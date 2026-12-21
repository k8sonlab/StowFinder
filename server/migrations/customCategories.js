import { query, exec, execMultiple, isPostgresDB } from '../db.js';

// Tables for user-defined categories: field definitions, dropdown options, items ("entries") and their typed values.
// Ids are UUIDs made by the app, like everywhere else. SQLite does not enforce foreign keys here, so the models
// delete child rows themselves; the references document the structure and are enforced on PostgreSQL.
export async function createCustomCategorySchema() {
  const pg = isPostgresDB();
  const id = pg ? 'UUID' : 'TEXT';
  const text = (length) => (pg ? `VARCHAR(${length})` : 'TEXT');
  const timestamp = pg ? 'TIMESTAMP' : 'DATETIME';
  const bool = pg ? 'BOOLEAN' : 'INTEGER';
  const falseValue = pg ? 'FALSE' : '0';
  const real = pg ? 'DOUBLE PRECISION' : 'REAL';
  const date = pg ? 'DATE' : 'TEXT';

  // categories already exists; it gains an emoji and a key that marks the migrated built-in categories
  if (pg) {
    await exec(`ALTER TABLE categories ADD COLUMN IF NOT EXISTS emoji ${text(16)}`);
    await exec(`ALTER TABLE categories ADD COLUMN IF NOT EXISTS legacy_key ${text(50)}`);
  } else {
    const columns = new Set((await query('PRAGMA table_info(categories)')).map((column) => column.name));
    if (!columns.has('emoji')) await exec('ALTER TABLE categories ADD COLUMN emoji TEXT');
    if (!columns.has('legacy_key')) await exec('ALTER TABLE categories ADD COLUMN legacy_key TEXT');
  }

  await execMultiple([
    `CREATE TABLE IF NOT EXISTS category_fields (
      id ${id} PRIMARY KEY,
      category_id ${id} NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      key ${text(100)} NOT NULL,
      label ${text(255)} NOT NULL,
      type ${text(20)} NOT NULL CHECK (type IN ('text', 'dropdown', 'boolean', 'expiry', 'integer', 'decimal')),
      is_important ${bool} NOT NULL DEFAULT ${falseValue},
      is_required ${bool} NOT NULL DEFAULT ${falseValue},
      is_core ${bool} NOT NULL DEFAULT ${falseValue},
      is_hidden ${bool} NOT NULL DEFAULT ${falseValue},
      is_card_title ${bool} NOT NULL DEFAULT ${falseValue},
      yellow_days INTEGER,
      red_days INTEGER,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at ${timestamp} DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (category_id, key)
    )`,
    `CREATE TABLE IF NOT EXISTS category_field_options (
      id ${id} PRIMARY KEY,
      field_id ${id} NOT NULL REFERENCES category_fields(id) ON DELETE CASCADE,
      value ${text(255)} NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      UNIQUE (field_id, value)
    )`,
    // An entry is one item of a category. A migrated item keeps its old id, so links to it stay valid.
    `CREATE TABLE IF NOT EXISTS entries (
      id ${id} PRIMARY KEY,
      category_id ${id} NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
      container_id ${id} REFERENCES containers(id),
      quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
      notes TEXT,
      created_at ${timestamp} DEFAULT CURRENT_TIMESTAMP,
      updated_at ${timestamp} DEFAULT CURRENT_TIMESTAMP
    )`,
    // One row per filled-in field; the column used follows the field's type
    `CREATE TABLE IF NOT EXISTS entry_values (
      entry_id ${id} NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      field_id ${id} NOT NULL REFERENCES category_fields(id) ON DELETE CASCADE,
      text_value TEXT,
      number_value ${real},
      date_value ${date},
      bool_value ${bool},
      PRIMARY KEY (entry_id, field_id),
      CHECK ((CASE WHEN text_value IS NOT NULL THEN 1 ELSE 0 END) + (CASE WHEN number_value IS NOT NULL THEN 1 ELSE 0 END)
           + (CASE WHEN date_value IS NOT NULL THEN 1 ELSE 0 END) + (CASE WHEN bool_value IS NOT NULL THEN 1 ELSE 0 END) <= 1)
    )`,
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_legacy_key ON categories(legacy_key) WHERE legacy_key IS NOT NULL',
    'CREATE INDEX IF NOT EXISTS idx_category_fields_category ON category_fields(category_id)',
    'CREATE INDEX IF NOT EXISTS idx_field_options_field ON category_field_options(field_id)',
    'CREATE INDEX IF NOT EXISTS idx_entries_category ON entries(category_id)',
    'CREATE INDEX IF NOT EXISTS idx_entries_container ON entries(container_id)',
    'CREATE INDEX IF NOT EXISTS idx_entry_values_date ON entry_values(field_id, date_value)',
    'CREATE INDEX IF NOT EXISTS idx_entry_values_number ON entry_values(field_id, number_value)',
    // Text values are not indexed: a long multibyte value can exceed PostgreSQL's index entry size
    'DROP INDEX IF EXISTS idx_entry_values_text',
    'CREATE INDEX IF NOT EXISTS idx_entry_values_field ON entry_values(field_id)'
  ]);

  // category_fields from before required and core (Name) fields existed
  if (pg) {
    await exec(`ALTER TABLE category_fields ADD COLUMN IF NOT EXISTS is_required ${bool} NOT NULL DEFAULT ${falseValue}`);
    await exec(`ALTER TABLE category_fields ADD COLUMN IF NOT EXISTS is_core ${bool} NOT NULL DEFAULT ${falseValue}`);
    await exec(`ALTER TABLE category_fields ADD COLUMN IF NOT EXISTS is_hidden ${bool} NOT NULL DEFAULT ${falseValue}`);
    await exec(`ALTER TABLE category_fields ADD COLUMN IF NOT EXISTS is_card_title ${bool} NOT NULL DEFAULT ${falseValue}`);
  } else {
    const fieldColumns = new Set((await query('PRAGMA table_info(category_fields)')).map((column) => column.name));
    if (!fieldColumns.has('is_required')) await exec(`ALTER TABLE category_fields ADD COLUMN is_required ${bool} NOT NULL DEFAULT ${falseValue}`);
    if (!fieldColumns.has('is_core')) await exec(`ALTER TABLE category_fields ADD COLUMN is_core ${bool} NOT NULL DEFAULT ${falseValue}`);
    if (!fieldColumns.has('is_hidden')) await exec(`ALTER TABLE category_fields ADD COLUMN is_hidden ${bool} NOT NULL DEFAULT ${falseValue}`);
    if (!fieldColumns.has('is_card_title')) await exec(`ALTER TABLE category_fields ADD COLUMN is_card_title ${bool} NOT NULL DEFAULT ${falseValue}`);
  }
}
