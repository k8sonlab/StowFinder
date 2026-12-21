import { initializeDatabase, isPostgresDB, closeDatabase, query, queryOne, exec, execMultiple, getDatabase, withDatabaseLock } from '../db.js';
import { randomUUID } from 'crypto';
import { createCustomCategorySchema } from './customCategories.js';
import { addUserDisplayName } from './userDisplayName.js';
import { renameLocationTables } from './renameLocationTables.js';
import { migrateBuiltInCategories } from './builtinCategories.js';
import { ensureNameFields } from './nameFields.js';
import { ensureContainerTypes } from './containerTypes.js';
import dotenv from 'dotenv';

dotenv.config();

async function runMigrations() {
  try {
    console.log('\n🔄 Running database migrations...');
    
    // Initialize database if not already done
    try {
      getDatabase();
    } catch (e) {
      await initializeDatabase();
    }
    const isPG = isPostgresDB();

    // Installs from before v2 call these tables shelves and boxes
    // Under the lock shared by every server on this database, so two replicas starting together cannot both rename
    await withDatabaseLock(() => renameLocationTables());

    if (isPG) {
      // PostgreSQL migrations
      const statements = [
        `CREATE TABLE IF NOT EXISTS categories (
          id UUID PRIMARY KEY,
          name VARCHAR(255) NOT NULL UNIQUE,
          sort_order INTEGER,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS locations (
          id UUID PRIMARY KEY,
          shelf_code VARCHAR(50) NOT NULL UNIQUE,
          location VARCHAR(255) NOT NULL,
          notes TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS containers (
          id UUID PRIMARY KEY,
          shelf_id UUID REFERENCES locations(id),
          storage_id VARCHAR(100) NOT NULL UNIQUE,
          box_name VARCHAR(255),
          box_type VARCHAR(100),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS items (
          id UUID PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          item_type VARCHAR(100),
          category_id UUID REFERENCES categories(id),
          box_id UUID REFERENCES containers(id),
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          parameters JSONB,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS catalog_enums (
          id UUID PRIMARY KEY,
          enum_type VARCHAR(100) NOT NULL,
          value VARCHAR(255) NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(enum_type, value)
        )`,
        
        `CREATE TABLE IF NOT EXISTS rc_parts (
          id UUID PRIMARY KEY,
          name VARCHAR(255),
          company VARCHAR(255),
          model VARCHAR(255),
          item_code VARCHAR(255) NOT NULL,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id UUID REFERENCES containers(id),
          category_id UUID REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS screws (
          id UUID PRIMARY KEY,
          name VARCHAR(255),
          size VARCHAR(255),
          length VARCHAR(255),
          head_type VARCHAR(255),
          drive_type VARCHAR(255),
          thread_type VARCHAR(255),
          color VARCHAR(255),
          material VARCHAR(255),
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id UUID REFERENCES containers(id),
          category_id UUID REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS nuts (
          id UUID PRIMARY KEY,
          name VARCHAR(255),
          size VARCHAR(255),
          type VARCHAR(255),
          color VARCHAR(255),
          has_washer BOOLEAN DEFAULT false,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id UUID REFERENCES containers(id),
          category_id UUID REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS bearings (
          id UUID PRIMARY KEY,
          name VARCHAR(255),
          type VARCHAR(255),
          seal_type VARCHAR(255),
          id_inner DECIMAL(10, 3),
          od DECIMAL(10, 3),
          width DECIMAL(10, 3),
          flanged BOOLEAN DEFAULT false,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id UUID REFERENCES containers(id),
          category_id UUID REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
                `CREATE TABLE IF NOT EXISTS bearings (
          id UUID PRIMARY KEY,
          name VARCHAR(255),
          type VARCHAR(255),
          id_inner DECIMAL(10, 3),
          od DECIMAL(10, 3),
          width DECIMAL(10, 3),
          flanged BOOLEAN DEFAULT false,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id UUID REFERENCES containers(id),
          category_id UUID REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS washers_bearings (
          id UUID PRIMARY KEY,
          category VARCHAR(50) NOT NULL,
          name VARCHAR(255) NOT NULL,
          inner_diameter DECIMAL(10, 3),
          outer_diameter DECIMAL(10, 3),
          thickness DECIMAL(10, 3),
          subtype VARCHAR(255),
          material VARCHAR(255),
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id UUID REFERENCES containers(id),
          category_id UUID REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS oil_pastes (
          id UUID PRIMARY KEY,
          name VARCHAR(255),
          company VARCHAR(255),
          type VARCHAR(255),
          characteristic TEXT,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id UUID REFERENCES containers(id),
          category_id UUID REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS batteries (
          id UUID PRIMARY KEY,
          size VARCHAR(255),
          company VARCHAR(255),
          model VARCHAR(255),
          type VARCHAR(255),
          expiration_date DATE,
          mah INTEGER,
          rechargeable BOOLEAN DEFAULT FALSE,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id UUID REFERENCES containers(id),
          category_id UUID REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS other_items (
          id UUID PRIMARY KEY,
          item_type VARCHAR(255),
          name VARCHAR(255),
          size VARCHAR(255),
          company VARCHAR(255),
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id UUID REFERENCES containers(id),
          category_id UUID REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS cables (
          id UUID PRIMARY KEY,
          name VARCHAR(255),
          cable_type VARCHAR(255),
          end_a VARCHAR(255),
          end_b VARCHAR(255),
          length VARCHAR(255),
          gauge VARCHAR(255),
          color VARCHAR(255),
          company VARCHAR(255),
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id UUID REFERENCES containers(id),
          category_id UUID REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        
        `CREATE TABLE IF NOT EXISTS users (
          id UUID PRIMARY KEY,
          username VARCHAR(100) NOT NULL UNIQUE,
          password_hash VARCHAR(255),
          role VARCHAR(10) NOT NULL DEFAULT 'read',
          disabled INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          last_login_at TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS sessions (
          id VARCHAR(64) PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at BIGINT NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          user_agent VARCHAR(200)
        )`,

        `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,

        `CREATE TABLE IF NOT EXISTS app_settings (
          key VARCHAR(100) PRIMARY KEY,
          value VARCHAR(500) NOT NULL
        )`,

        `CREATE TABLE IF NOT EXISTS user_identities (
          id UUID PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          issuer VARCHAR(300) NOT NULL,
          subject VARCHAR(255) NOT NULL,
          email VARCHAR(320),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (issuer, subject),
          UNIQUE (user_id, issuer)
        )`,

        `CREATE TABLE IF NOT EXISTS photos (
          id UUID PRIMARY KEY,
          caption VARCHAR(255) NOT NULL DEFAULT '',
          mime_type VARCHAR(50) NOT NULL,
          size_bytes INTEGER NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          data BYTEA NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS photo_hotspots (
          id UUID PRIMARY KEY,
          photo_id UUID NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
          x DOUBLE PRECISION NOT NULL,
          y DOUBLE PRECISION NOT NULL,
          w DOUBLE PRECISION NOT NULL,
          h DOUBLE PRECISION NOT NULL,
          target_type VARCHAR(20) NOT NULL,
          target_id UUID,
          label VARCHAR(100) NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE INDEX IF NOT EXISTS idx_photo_hotspots_photo ON photo_hotspots(photo_id)`,
        `CREATE INDEX IF NOT EXISTS idx_photo_hotspots_target ON photo_hotspots(target_type, target_id)`,
        `CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_items_box ON items(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_items_name ON items(name)`,
        `CREATE INDEX IF NOT EXISTS idx_boxes_shelf ON containers(shelf_id)`,
        `CREATE INDEX IF NOT EXISTS idx_boxes_storage_id ON containers(storage_id)`,
        `CREATE INDEX IF NOT EXISTS idx_catalog_type ON catalog_enums(enum_type)`,
        `CREATE INDEX IF NOT EXISTS idx_rc_parts_box ON rc_parts(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_rc_parts_company ON rc_parts(company)`,
        `CREATE INDEX IF NOT EXISTS idx_rc_parts_item_code ON rc_parts(item_code)`,
        `CREATE INDEX IF NOT EXISTS idx_screws_box ON screws(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_screws_size ON screws(size)`,
        `CREATE INDEX IF NOT EXISTS idx_screws_category ON screws(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_nuts_box ON nuts(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_nuts_size ON nuts(size)`,
        `CREATE INDEX IF NOT EXISTS idx_nuts_category ON nuts(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_bearings_box ON bearings(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_bearings_type ON bearings(type)`,
        `CREATE INDEX IF NOT EXISTS idx_bearings_category ON bearings(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_oil_pastes_box ON oil_pastes(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_oil_pastes_company ON oil_pastes(company)`,
        `CREATE INDEX IF NOT EXISTS idx_oil_pastes_type ON oil_pastes(type)`,
        `CREATE INDEX IF NOT EXISTS idx_batteries_box ON batteries(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_batteries_company ON batteries(company)`,
        `CREATE INDEX IF NOT EXISTS idx_batteries_size ON batteries(size)`,
        `CREATE INDEX IF NOT EXISTS idx_other_items_box ON other_items(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_other_items_item_type ON other_items(item_type)`,
        `CREATE INDEX IF NOT EXISTS idx_other_items_category ON other_items(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_washers_bearings_category ON washers_bearings(category)`,
        `CREATE INDEX IF NOT EXISTS idx_washers_bearings_subtype ON washers_bearings(subtype)`,
        `CREATE INDEX IF NOT EXISTS idx_washers_bearings_box ON washers_bearings(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_washers_bearings_category_id ON washers_bearings(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_washers_bearings_od ON washers_bearings(outer_diameter)`
      ];

      for (const statement of statements) {
        await exec(statement);
      }

      await exec(`
        DO $$
        DECLARE
          quantity_column RECORD;
        BEGIN
          FOR quantity_column IN
            SELECT table_schema, table_name
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name IN ('items', 'rc_parts', 'screws', 'nuts', 'bearings',
                                 'washers_bearings', 'oil_pastes', 'batteries', 'other_items', 'cables')
              AND column_name = 'quantity'
              AND data_type IN ('smallint', 'bigint', 'real', 'double precision', 'numeric')
          LOOP
            EXECUTE format(
              'ALTER TABLE %I.%I ALTER COLUMN quantity TYPE INTEGER USING floor(quantity)::integer',
              quantity_column.table_schema, quantity_column.table_name
            );
          END LOOP;
        END;
        $$;
      `);
    } else {
      // SQLite migrations
      const statements = [
        `CREATE TABLE IF NOT EXISTS categories (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          sort_order INTEGER,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS locations (
          id TEXT PRIMARY KEY,
          shelf_code TEXT NOT NULL UNIQUE,
          location TEXT NOT NULL,
          notes TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS containers (
          id TEXT PRIMARY KEY,
          shelf_id TEXT REFERENCES locations(id),
          storage_id TEXT NOT NULL UNIQUE,
          box_name TEXT,
          box_type TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS items (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          item_type TEXT,
          category_id TEXT REFERENCES categories(id),
          box_id TEXT REFERENCES containers(id),
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          parameters TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS catalog_enums (
          id TEXT PRIMARY KEY,
          enum_type TEXT NOT NULL,
          value TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(enum_type, value)
        )`,

        `CREATE TABLE IF NOT EXISTS rc_parts (
          id TEXT PRIMARY KEY,
          name TEXT,
          company TEXT,
          model TEXT,
          item_code TEXT NOT NULL,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id TEXT REFERENCES containers(id),
          category_id TEXT REFERENCES categories(id),
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS screws (
          id TEXT PRIMARY KEY,
          name TEXT,
          size TEXT,
          length TEXT,
          head_type TEXT,
          drive_type TEXT,
          thread_type TEXT,
          color TEXT,
          material TEXT,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id TEXT REFERENCES containers(id),
          category_id TEXT REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS nuts (
          id TEXT PRIMARY KEY,
          name TEXT,
          size TEXT,
          type TEXT,
          color TEXT,
          has_washer BOOLEAN DEFAULT 0,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id TEXT REFERENCES containers(id),
          category_id TEXT REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS bearings (
          id TEXT PRIMARY KEY,
          name TEXT,
          type TEXT,
          seal_type TEXT,
          id_inner REAL,
          od REAL,
          width REAL,
          flanged BOOLEAN DEFAULT 0,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id TEXT REFERENCES containers(id),
          category_id TEXT REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS washers_bearings (
          id TEXT PRIMARY KEY,
          category TEXT NOT NULL,
          name TEXT NOT NULL,
          inner_diameter REAL,
          outer_diameter REAL,
          thickness REAL,
          subtype TEXT,
          material TEXT,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id TEXT REFERENCES containers(id),
          category_id TEXT REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS oil_pastes (
          id TEXT PRIMARY KEY,
          name TEXT,
          company TEXT,
          type TEXT,
          characteristic TEXT,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id TEXT REFERENCES containers(id),
          category_id TEXT REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS batteries (
          id TEXT PRIMARY KEY,
          size TEXT,
          company TEXT,
          model TEXT,
          type TEXT,
          expiration_date DATE,
          mah INTEGER,
          rechargeable INTEGER DEFAULT 0,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id TEXT REFERENCES containers(id),
          category_id TEXT REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS other_items (
          id TEXT PRIMARY KEY,
          item_type TEXT,
          name TEXT,
          size TEXT,
          company TEXT,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id TEXT REFERENCES containers(id),
          category_id TEXT REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS cables (
          id TEXT PRIMARY KEY,
          name TEXT,
          cable_type TEXT,
          end_a TEXT,
          end_b TEXT,
          length TEXT,
          gauge TEXT,
          color TEXT,
          company TEXT,
          quantity INTEGER DEFAULT 0,
          notes TEXT,
          box_id TEXT REFERENCES containers(id),
          category_id TEXT REFERENCES categories(id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,

        `CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          password_hash TEXT,
          role TEXT NOT NULL DEFAULT 'read',
          disabled INTEGER NOT NULL DEFAULT 0,
          created_at DATETIME DEFAULT CURRENT_DATETIME,
          updated_at DATETIME DEFAULT CURRENT_DATETIME,
          last_login_at DATETIME
        )`,

        `CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at INTEGER NOT NULL,
          created_at DATETIME DEFAULT CURRENT_DATETIME,
          user_agent TEXT
        )`,

        `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,

        `CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )`,

        `CREATE TABLE IF NOT EXISTS user_identities (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          issuer TEXT NOT NULL,
          subject TEXT NOT NULL,
          email TEXT,
          created_at DATETIME DEFAULT CURRENT_DATETIME,
          UNIQUE (issuer, subject),
          UNIQUE (user_id, issuer)
        )`,

        `CREATE TABLE IF NOT EXISTS photos (
          id TEXT PRIMARY KEY,
          caption TEXT NOT NULL DEFAULT '',
          mime_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          data BLOB NOT NULL,
          created_at DATETIME DEFAULT CURRENT_DATETIME,
          updated_at DATETIME DEFAULT CURRENT_DATETIME
        )`,

        `CREATE TABLE IF NOT EXISTS photo_hotspots (
          id TEXT PRIMARY KEY,
          photo_id TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
          x REAL NOT NULL,
          y REAL NOT NULL,
          w REAL NOT NULL,
          h REAL NOT NULL,
          target_type TEXT NOT NULL,
          target_id TEXT,
          label TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at DATETIME DEFAULT CURRENT_DATETIME
        )`,

        `CREATE INDEX IF NOT EXISTS idx_photo_hotspots_photo ON photo_hotspots(photo_id)`,
        `CREATE INDEX IF NOT EXISTS idx_photo_hotspots_target ON photo_hotspots(target_type, target_id)`,
        `CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_items_box ON items(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_items_name ON items(name)`,
        `CREATE INDEX IF NOT EXISTS idx_boxes_shelf ON containers(shelf_id)`,
        `CREATE INDEX IF NOT EXISTS idx_boxes_storage_id ON containers(storage_id)`,
        `CREATE INDEX IF NOT EXISTS idx_catalog_type ON catalog_enums(enum_type)`,
        `CREATE INDEX IF NOT EXISTS idx_rc_parts_box ON rc_parts(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_rc_parts_company ON rc_parts(company)`,
        `CREATE INDEX IF NOT EXISTS idx_rc_parts_item_code ON rc_parts(item_code)`,
        `CREATE INDEX IF NOT EXISTS idx_screws_box ON screws(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_screws_size ON screws(size)`,
        `CREATE INDEX IF NOT EXISTS idx_screws_category ON screws(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_nuts_box ON nuts(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_nuts_size ON nuts(size)`,
        `CREATE INDEX IF NOT EXISTS idx_nuts_category ON nuts(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_bearings_box ON bearings(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_bearings_type ON bearings(type)`,
        `CREATE INDEX IF NOT EXISTS idx_bearings_category ON bearings(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_oil_pastes_box ON oil_pastes(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_oil_pastes_company ON oil_pastes(company)`,
        `CREATE INDEX IF NOT EXISTS idx_oil_pastes_type ON oil_pastes(type)`,
        `CREATE INDEX IF NOT EXISTS idx_batteries_box ON batteries(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_batteries_company ON batteries(company)`,
        `CREATE INDEX IF NOT EXISTS idx_batteries_size ON batteries(size)`,
        `CREATE INDEX IF NOT EXISTS idx_other_items_box ON other_items(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_other_items_item_type ON other_items(item_type)`,
        `CREATE INDEX IF NOT EXISTS idx_other_items_category ON other_items(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_washers_bearings_category ON washers_bearings(category)`,
        `CREATE INDEX IF NOT EXISTS idx_washers_bearings_subtype ON washers_bearings(subtype)`,
        `CREATE INDEX IF NOT EXISTS idx_washers_bearings_box ON washers_bearings(box_id)`,
        `CREATE INDEX IF NOT EXISTS idx_washers_bearings_category_id ON washers_bearings(category_id)`,
        `CREATE INDEX IF NOT EXISTS idx_washers_bearings_od ON washers_bearings(outer_diameter)`
      ];

      await execMultiple(statements);
      await execMultiple([
        'items', 'rc_parts', 'screws', 'nuts', 'bearings', 'washers_bearings',
        'oil_pastes', 'batteries', 'other_items', 'cables'
      ].map(table => `UPDATE ${table} SET quantity = CAST(quantity AS INTEGER) - CASE WHEN quantity < 0 THEN 1 ELSE 0 END WHERE quantity != CAST(quantity AS INTEGER)`));
    }

    for (const statement of [
      `CREATE INDEX IF NOT EXISTS idx_cables_box ON cables(box_id)`,
      `CREATE INDEX IF NOT EXISTS idx_cables_type ON cables(cable_type)`,
      `CREATE INDEX IF NOT EXISTS idx_cables_category ON cables(category_id)`
    ]) {
      await exec(statement);
    }

    await createCustomCategorySchema();
    await addUserDisplayName();

    // Cables has no old table, so its category is created here
    if (!(await queryOne(`SELECT id FROM categories WHERE name = ${isPostgresDB() ? '$1' : '?'}`, ['Cables']))) {
      await exec(`INSERT INTO categories (id, name) VALUES (${isPostgresDB() ? '$1, $2' : '?, ?'})`, [randomUUID(), 'Cables']);
    }

    // Clean up legacy Bearings category and old bearing items
    try {
      // Find and delete old Bearings category and its items
      const bearingsResult = await query(`SELECT id FROM categories WHERE name = ${isPostgresDB() ? '$1' : '?'}`, ['Bearings']);
      if (bearingsResult && bearingsResult.length > 0) {
        const bearingsCatId = bearingsResult[0].id;
        // A category of the same name that was built with custom fields is the user's own: leave it alone
        const mark = isPostgresDB() ? '$1' : '?';
        const ownFields = await queryOne(`SELECT COUNT(*) AS count FROM category_fields WHERE category_id = ${mark} AND is_core = ${isPostgresDB() ? '$2' : '?'}`, [bearingsCatId, isPostgresDB() ? false : 0]);
        const ownEntries = await queryOne(`SELECT COUNT(*) AS count FROM entries WHERE category_id = ${mark}`, [bearingsCatId]);
        // Only a category that still holds old bearing items is the legacy one; an empty one may be the user's new category
        const legacyItems = await queryOne(`SELECT COUNT(*) AS count FROM items WHERE category_id = ${mark} AND item_type = 'Bearings'`, [bearingsCatId]);
        if (Number(ownFields?.count) + Number(ownEntries?.count) === 0 && Number(legacyItems?.count) > 0) {
          // Delete items with old Bearings category
          await exec(`DELETE FROM items WHERE category_id = ${isPostgresDB() ? '$1' : '?'} AND item_type = ${isPostgresDB() ? '$2' : '?'}`, [bearingsCatId, 'Bearings']);
          // Delete the Bearings category itself
          await exec(`DELETE FROM categories WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [bearingsCatId]);
          console.log('🧹 Cleaned up legacy Bearings category');
        }
      }
    } catch (e) {
      // Category might not exist, that's okay
    }

    // Built-in categories become custom categories (fields, options, entries); one replica at a time
    await withDatabaseLock(() => migrateBuiltInCategories());
    // Container types (B = Boxes ...) and the type of every container
    await withDatabaseLock(() => ensureContainerTypes());
    // Every category has its core Name field
    await withDatabaseLock(() => ensureNameFields());

    console.log('✅ Database migrations completed successfully\n');
    // Don't close database here - let the caller (index.js) manage database lifecycle
  } catch (error) {
    console.error('❌ Migration error:', error.message);
    // Only close database if running migrations standalone
    if (import.meta.url === `file://${process.argv[1]}`) {
      await closeDatabase();
      process.exit(1);
    } else {
      throw error;
    }
  }
}

export { runMigrations };

// Only run migrations if this file is executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  runMigrations();
}
