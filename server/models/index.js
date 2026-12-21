import { query, queryOne, exec, execReturning, execTransaction, isPostgresDB } from '../db.js';
import { v4 as uuidv4 } from 'uuid';
import { debugLog } from '../utils/logging.js';
import { ApiError, CategoryField, Entry, isValidId, withDefinitionLock } from './customCategories.js';

const NOW = () => isPostgresDB() ? 'NOW()' : "datetime('now')";

function integerQuantity(value = 0) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 2147483647) {
    throw new Error('Quantity must be a non-negative number no greater than 2147483647');
  }
  return Math.floor(number);
}

const quantityTables = {
  item: 'items',
  rc_part: 'rc_parts',
  screw: 'screws',
  nut: 'nuts',
  bearing: 'bearings',
  washer_bearing: 'washers_bearings',
  oil_paste: 'oil_pastes',
  battery: 'batteries',
  other_item: 'other_items',
  cable: 'cables'
};

export function isQuantitySourceType(sourceType) {
  return typeof sourceType === 'string' && Object.hasOwn(quantityTables, sourceType);
}

export async function updateItemQuantity(id, sourceType, quantity, expectedQuantity) {
  if (!isQuantitySourceType(sourceType)) throw new Error('Invalid item source type');
  const table = quantityTables[sourceType];
  const placeholders = isPostgresDB() ? ['$1', '$2', '$3'] : ['?', '?', '?'];
  const rows = await execReturning(`
    UPDATE ${table}
    SET quantity = ${placeholders[0]}, updated_at = ${NOW()}
    WHERE id = ${placeholders[1]} AND quantity = ${placeholders[2]}
    RETURNING id, quantity
  `, [quantity, id, expectedQuantity]);
  if (rows.length > 0) return { item: { ...rows[0], source_type: sourceType } };
  const existing = await queryOne(`SELECT id, quantity FROM ${table} WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [id]);
  return existing ? { conflict: true, quantity: existing.quantity } : { notFound: true };
}

export class Item {
  static async getAll(filters = {}) {
    let sql = `
      SELECT i.*, c.name as category_name, b.box_name, b.storage_id, s.location, 'item' as source_type
      FROM items i
      LEFT JOIN categories c ON i.category_id = c.id
      LEFT JOIN containers b ON i.box_id = b.id
      LEFT JOIN locations s ON b.shelf_id = s.id
      WHERE i.item_type NOT IN ('RC Parts', 'Screws', 'Nuts', 'Bearings', 'Oils/Pastes') AND i.item_type != 'Other Items'
    `;
    const params = [];
    let paramCount = 1;
    const ph = () => isPostgresDB() ? `$${paramCount++}` : '?';
    const likeOp = isPostgresDB() ? 'ILIKE' : 'LIKE';

    if (filters.category_id && filters.category_id !== '') {
      sql += ` AND i.category_id = ${ph()}`;
      params.push(filters.category_id);
    }
    if (filters.box_id) {
      sql += ` AND i.box_id = ${ph()}`;
      params.push(filters.box_id);
    }
    if (filters.item_type) {
      sql += ` AND i.item_type = ${ph()}`;
      params.push(filters.item_type);
    }
    if (filters.search) {
      sql += ` AND (i.name ${likeOp} ${ph()} OR b.storage_id ${likeOp} ${ph()} OR i.notes ${likeOp} ${ph()} OR CAST(i.parameters AS TEXT) ${likeOp} ${ph()})`;
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
    }

    sql += ` ORDER BY i.name`;

    return await query(sql, params);
  }

  static async getById(id) {
    const sql = `SELECT i.*, c.name as category_name, b.box_name, b.storage_id, s.location
       FROM items i
       LEFT JOIN categories c ON i.category_id = c.id
       LEFT JOIN containers b ON i.box_id = b.id
       LEFT JOIN locations s ON b.shelf_id = s.id
       WHERE i.id = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [id]);
  }

  static async create(data) {
    const id = uuidv4();
    const { name, item_type, category_id, box_id, quantity, notes, parameters } = data;
    const now = NOW();
    
    let sql = `INSERT INTO items (id, name, item_type, category_id, box_id, quantity, notes, parameters, created_at, updated_at)
       VALUES (`;
    
    if (isPostgresDB()) {
      sql += `$1, $2, $3, $4, $5, $6, $7, $8, ${now}, ${now})`;
    } else {
      sql += `?, ?, ?, ?, ?, ?, ?, ?, ${now}, ${now})`;
    }
    
    await exec(sql, [id, name, item_type, category_id, box_id, integerQuantity(quantity ?? 0), notes || null, JSON.stringify(parameters || {})]);
    return await Item.getById(id);
  }

  static async update(id, data) {
    const { name, item_type, category_id, box_id, quantity, notes, parameters } = data;
    const now = NOW();
    
    let sql = `UPDATE items SET name = `;
    
    if (isPostgresDB()) {
      sql += `$1, item_type = $2, category_id = $3, box_id = $4, quantity = $5, notes = $6, parameters = $7, updated_at = ${now} WHERE id = $8`;
    } else {
      sql += `?, item_type = ?, category_id = ?, box_id = ?, quantity = ?, notes = ?, parameters = ?, updated_at = ${now} WHERE id = ?`;
    }
    
    await exec(sql, [name, item_type, category_id, box_id, integerQuantity(quantity ?? 0), notes || null, JSON.stringify(parameters || {}), id]);
    return await Item.getById(id);
  }

  static async delete(id) {
    const sql = `DELETE FROM items WHERE id = ${isPostgresDB() ? '$1' : '?'}`;
    await exec(sql, [id]);
    return { id };
  }
}

export class Category {
  static async getAll() {
    // Other Items is the generic catch-all, so it always comes first
    return await query(`SELECT * FROM categories ORDER BY CASE WHEN name = 'Other Items' THEN 0 ELSE 1 END, sort_order, name`);
  }

  static async create(name, emoji) {
    // Check if category already exists
    const existing = await Category.getByName(name);
    if (existing) return existing;

    const id = uuidv4();
    const now = NOW();
    const symbol = Category.cleanEmoji(emoji);
    const sql = `INSERT INTO categories (id, name, emoji, created_at) VALUES (${isPostgresDB() ? '$1, $2, $3' : '?, ?, ?'}, ${now})`;
    await exec(sql, [id, name, symbol]);
    return { id, name, emoji: symbol };
  }

  static cleanEmoji(emoji) {
    if (emoji === undefined || emoji === null || emoji === '') return null;
    if (typeof emoji !== 'string' || emoji.trim().length > 16) throw new ApiError('emoji must be a short piece of text such as 🔋', 400);
    return emoji.trim();
  }

  // Rename, change the emoji or the position of a category
  static async update(id, body = {}) {
    const ph = (index) => (isPostgresDB() ? `$${index}` : '?');
    const existing = isValidId(id) && await queryOne(`SELECT * FROM categories WHERE id = ${ph(1)}`, [id]);
    if (!existing) return null;
    const sets = [];
    const values = [];
    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || body.name.trim() === '' || body.name.trim().length > 255) throw new ApiError('name must be 1 to 255 characters', 400);
      const taken = await queryOne(`SELECT id FROM categories WHERE name = ${ph(1)} AND id != ${ph(2)}`, [body.name.trim(), id]);
      if (taken) throw new ApiError('A category with that name already exists', 409);
      values.push(body.name.trim());
      sets.push(`name = ${ph(values.length)}`);
    }
    if (body.emoji !== undefined) {
      values.push(Category.cleanEmoji(body.emoji));
      sets.push(`emoji = ${ph(values.length)}`);
    }
    if (body.sort_order !== undefined) {
      if (!Number.isInteger(body.sort_order) || Math.abs(body.sort_order) > 1000000) throw new ApiError('sort_order must be a whole number', 400);
      values.push(body.sort_order);
      sets.push(`sort_order = ${ph(values.length)}`);
    }
    if (sets.length > 0) {
      values.push(id);
      await exec(`UPDATE categories SET ${sets.join(', ')} WHERE id = ${ph(values.length)}`, values);
    }
    return queryOne(`SELECT * FROM categories WHERE id = ${ph(1)}`, [id]);
  }

  static async getByName(name) {
    const sql = `SELECT * FROM categories WHERE name = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [name]);
  }

  // A category that still holds items is only deleted with force, which deletes the items and their values too
  static async delete(id, { force = false } = {}) {
    // Checked and deleted while no entry is being written, so a category cannot lose a just-saved item
    return withDefinitionLock(async () => {
      if (!isValidId(id) || !(await queryOne(`SELECT id FROM categories WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [id]))) return null;
      // A category that still holds items made with its own fields cannot be removed from under them
      const count = await Entry.countForCategory(id);
      if (count > 0 && !force) throw new ApiError('This category still has items. Delete or move them first.', 409, { in_use: count });
      const mark = isPostgresDB() ? '$1' : '?';
      // Its field definitions go with it
      const fieldCount = (await CategoryField.listForCategory(id)).length;
      await execTransaction([
        ...(count > 0 ? [
          { sql: `DELETE FROM entry_values WHERE entry_id IN (SELECT id FROM entries WHERE category_id = ${mark})`, params: [id] },
          { sql: `DELETE FROM entries WHERE category_id = ${mark}`, params: [id] },
          // Nothing may be left that points at the category when it goes
          {
            sql: `SELECT COUNT(*) AS count FROM entries WHERE category_id = ${mark}`,
            params: [id],
            verify: (row) => (Number(row.count) === 0 ? null : new ApiError(`Nothing was changed: ${Number(row.count)} of ${count} items were still in this category after deleting them.`, 409, { before: count, after: Number(row.count) }))
          }
        ] : []),
        ...(await CategoryField.deleteStatementsForCategory(id)),
        { sql: `DELETE FROM categories WHERE id = ${isPostgresDB() ? '$1' : '?'}`, params: [id] }
      ]);
      return { id, deleted_items: count, deleted_fields: fieldCount };
    });
  }
}

export class Shelf {
  static async getAll() {
    return await query('SELECT * FROM locations ORDER BY shelf_code');
  }

  static async create(shelf_code, location, notes = '') {
    // Check if shelf already exists
    const existing = await Shelf.getByCode(shelf_code);
    if (existing) return existing;

    const id = uuidv4();
    const now = NOW();
    const sql = `INSERT INTO locations (id, shelf_code, location, notes, created_at) VALUES (${isPostgresDB() ? '$1, $2, $3, $4' : '?, ?, ?, ?'}, ${now})`;
    await exec(sql, [id, shelf_code, location, notes]);
    return { id, shelf_code, location, notes };
  }

  static async getById(id) {
    const sql = `SELECT * FROM locations WHERE id = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [id]);
  }

  static async getByCode(shelf_code) {
    const sql = `SELECT * FROM locations WHERE shelf_code = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [shelf_code]);
  }

  static async update(id, { location = '', notes = '' }) {
    const sql = `UPDATE locations SET location = ${isPostgresDB() ? '$1' : '?'}, notes = ${isPostgresDB() ? '$2' : '?'} WHERE id = ${isPostgresDB() ? '$3' : '?'}`;
    await exec(sql, [location, notes, id]);
    return await Shelf.getById(id);
  }

  // Rename a shelf (T21 -> S21). Its boxes are renumbered to match (T21-B01 -> S21-B01) and
  // auto-generated box names follow; custom names are kept. Items reference boxes by id.
  static async rename(id, new_code) {
    const ph = (n) => (isPostgresDB() ? `$${n}` : '?');
    const shelf = await Shelf.getById(id);
    if (!shelf) return null;
    const code = String(new_code ?? '').trim();
    if (!code) throw new Error('Location code is required');
    if (code === shelf.shelf_code) return { shelf, changes: [] };

    const clash = await Shelf.getByCode(code);
    if (clash && clash.id !== id) throw new Error(`Location ${code} already exists`);

    const boxes = await query(`SELECT * FROM containers WHERE shelf_id = ${ph(1)}`, [id]);
    const renamed = boxes.map((box) => {
      const storage_id = box.storage_id && box.storage_id.startsWith(`${shelf.shelf_code}-`)
        ? code + box.storage_id.slice(shelf.shelf_code.length)
        : box.storage_id;
      const box_name = !box.box_name || box.box_name === box.storage_id ? storage_id : box.box_name;
      return { id: box.id, storage_id, box_name };
    });
    for (const box of renamed) {
      const taken = await Box.getByStorageId(box.storage_id);
      if (taken && taken.shelf_id !== id) throw new Error(`Container ${box.storage_id} already exists`);
    }

    // Two steps in a transaction-free store: rename the boxes first, then the shelf
    for (const box of renamed) {
      await exec(`UPDATE containers SET storage_id = ${ph(1)}, box_name = ${ph(2)} WHERE id = ${ph(3)}`, [box.storage_id, box.box_name, box.id]);
    }
    await exec(`UPDATE locations SET shelf_code = ${ph(1)} WHERE id = ${ph(2)}`, [code, id]);
    const changes = boxes
      .map((box, i) => ({ old_storage_id: box.storage_id, new_storage_id: renamed[i].storage_id, box_name: renamed[i].box_name }))
      .sort((x, y) => x.old_storage_id.localeCompare(y.old_storage_id));
    return { shelf: await Shelf.getById(id), changes };
  }

  // Move every box of a shelf to another shelf. Each box takes the next free number on the target;
  // the source shelf stays (empty). Returns the old -> new labels so the boxes can be relabelled.
  static async moveBoxes(from_id, to_id) {
    if (from_id === to_id) throw new Error('Choose a different location');
    const from = await Shelf.getById(from_id);
    if (!from) return null;
    if (!(await Shelf.getById(to_id))) throw new Error('Target location not found');
    const changes = [];
    for (const box of await Box.getByShelfId(from_id)) {
      const moved = await Box.move(box.id, to_id);
      changes.push({ old_storage_id: box.storage_id, new_storage_id: moved.storage_id, box_name: moved.box_name, item_count: Number(box.item_count) || 0 });
    }
    return changes;
  }

  // Only empty shelves can be deleted. Returns null when the shelf does not exist.
  static async delete(id) {
    const ph = isPostgresDB() ? '$1' : '?';
    const shelf = await Shelf.getById(id);
    if (!shelf) return null;
    const row = await queryOne(`SELECT COUNT(*) AS count FROM containers WHERE shelf_id = ${ph}`, [id]);
    if (Number(row?.count) > 0) throw new Error('Cannot delete a location that still has containers. Delete or move its containers first.');
    await exec(`DELETE FROM locations WHERE id = ${ph}`, [id]);
    return { id };
  }
}

// The old per-kind tables are no longer written (their rows were copied into entries), so a box holds what its entries say
const OLD_BOX_ITEM_TABLES = ['items', 'rc_parts', 'screws', 'nuts', 'bearings', 'washers_bearings', 'oil_pastes', 'batteries', 'other_items', 'cables'];
const BOX_ITEM_COUNT = '(SELECT COUNT(*) FROM entries WHERE container_id = b.id) AS item_count';

export class Box {
  static async getAll() {
    const sql = `SELECT b.*, ${BOX_ITEM_COUNT}, s.shelf_code, s.location FROM containers b LEFT JOIN locations s ON b.shelf_id = s.id ORDER BY b.storage_id`;
    return await query(sql);
  }

  static async getByShelfId(shelf_id) {
    const sql = `SELECT b.*, ${BOX_ITEM_COUNT}, s.shelf_code FROM containers b LEFT JOIN locations s ON b.shelf_id = s.id WHERE b.shelf_id = ${isPostgresDB() ? '$1' : '?'} ORDER BY b.storage_id`;
    return await query(sql, [shelf_id]);
  }

  static async create(shelf_id, storage_id = null, box_name = '', box_type = '') {
    // If storage_id not provided, auto-generate based on shelf
    let finalStorageId = storage_id;
    let finalBoxName = box_name;
    
    if (!finalStorageId) {
      // Get shelf info
      const shelf = await Shelf.getById(shelf_id);
      if (!shelf) throw new Error('Location not found');
      
      finalStorageId = await Box.nextStorageId(shelf);
      finalBoxName = finalBoxName || finalStorageId;
    }
    
    // Check if box already exists
    const existing = await Box.getByStorageId(finalStorageId);
    if (existing) return existing;

    const id = uuidv4();
    const now = NOW();
    const sql = `INSERT INTO containers (id, shelf_id, storage_id, box_name, box_type, created_at) VALUES (${isPostgresDB() ? '$1, $2, $3, $4, $5' : '?, ?, ?, ?, ?'}, ${now})`;
    await exec(sql, [id, shelf_id, finalStorageId, finalBoxName, box_type]);
    return { id, shelf_id, storage_id: finalStorageId, box_name: finalBoxName, box_type };
  }

  static async getByStorageId(storage_id) {
    const sql = `SELECT * FROM containers WHERE storage_id = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [storage_id]);
  }

  static async update(id, { box_name = '', box_type = '' }) {
    const sql = `UPDATE containers SET box_name = ${isPostgresDB() ? '$1' : '?'}, box_type = ${isPostgresDB() ? '$2' : '?'} WHERE id = ${isPostgresDB() ? '$3' : '?'}`;
    await exec(sql, [box_name, box_type, id]);
    return await queryOne(`SELECT b.*, s.shelf_code, s.location FROM containers b LEFT JOIN locations s ON b.shelf_id = s.id WHERE b.id = ${isPostgresDB() ? '$1' : '?'}`, [id]);
  }

  // Lowest free box number on a shelf: B01, B03 exist -> B02; B01..B03 exist -> B04
  static async nextStorageId(shelf) {
    let n = 1;
    for (;;) {
      const candidate = `${shelf.shelf_code}-B${String(n).padStart(2, '0')}`;
      if (!(await Box.getByStorageId(candidate))) return candidate;
      n += 1;
    }
  }

  // Move a box to another shelf. The box gets the lowest free number on the target shelf
  // (e.g. S01-B03 -> T01-B05). Items reference the box by id, so they follow automatically.
  static async move(id, target_shelf_id) {
    const ph = (n) => (isPostgresDB() ? `$${n}` : '?');
    const box = await queryOne(`SELECT * FROM containers WHERE id = ${ph(1)}`, [id]);
    if (!box) return null;
    const shelf = await Shelf.getById(target_shelf_id);
    if (!shelf) throw new Error('Target location not found');
    if (box.shelf_id === shelf.id) return await Box.getWithShelf(id);

    const storage_id = await Box.nextStorageId(shelf);

    // Keep auto-generated names in sync with the new number; custom names are left alone
    const box_name = !box.box_name || box.box_name === box.storage_id ? storage_id : box.box_name;
    await exec(
      `UPDATE containers SET shelf_id = ${ph(1)}, storage_id = ${ph(2)}, box_name = ${ph(3)} WHERE id = ${ph(4)}`,
      [shelf.id, storage_id, box_name, id]
    );
    return await Box.getWithShelf(id);
  }

  static async getWithShelf(id) {
    return await queryOne(`SELECT b.*, s.shelf_code, s.location FROM containers b LEFT JOIN locations s ON b.shelf_id = s.id WHERE b.id = ${isPostgresDB() ? '$1' : '?'}`, [id]);
  }

  static async delete(id) {
    const mark = isPostgresDB() ? '$1' : '?';
    // Items of custom categories stay, just without a container. Done while no entry is being written,
    // so an item cannot be saved into a box that is being deleted.
    await withDefinitionLock(() => execTransaction([
      { sql: `UPDATE entries SET container_id = NULL WHERE container_id = ${mark}`, params: [id] },
      // The old tables keep their rows for one release; they must not hold the box back
      ...OLD_BOX_ITEM_TABLES.map((table) => ({ sql: `UPDATE ${table} SET box_id = NULL WHERE box_id = ${mark}`, params: [id] })),
      { sql: `DELETE FROM containers WHERE id = ${mark}`, params: [id] }
    ]));
    return { id };
  }
}

export class CatalogEnum {
  static async getByType(enum_type) {
    const sql = `SELECT value FROM catalog_enums WHERE enum_type = ${isPostgresDB() ? '$1' : '?'} ORDER BY value`;
    const rows = await query(sql, [enum_type]);
    return rows.map(r => r.value);
  }

  static async getByTypeAndValue(enum_type, value) {
    const sql = `SELECT * FROM catalog_enums WHERE enum_type = ${isPostgresDB() ? '$1' : '?'} AND value = ${isPostgresDB() ? '$2' : '?'}`;
    return await queryOne(sql, [enum_type, value]);
  }

  static async create(enum_type, value) {
    // Check if this enum value already exists
    const existing = await CatalogEnum.getByTypeAndValue(enum_type, value);
    if (existing) return existing;

    const id = uuidv4();
    const now = NOW();
    const sql = `INSERT INTO catalog_enums (id, enum_type, value, created_at) VALUES (${isPostgresDB() ? '$1, $2, $3' : '?, ?, ?'}, ${now})`;
    await exec(sql, [id, enum_type, value]);
    return { id, enum_type, value };
  }

  static async getAllTypes() {
    const rows = await query(`SELECT DISTINCT enum_type FROM catalog_enums ORDER BY enum_type`);
    return rows.map(r => r.enum_type);
  }

  static async delete(enum_type, value) {
    const sql = `DELETE FROM catalog_enums WHERE enum_type = ${isPostgresDB() ? '$1' : '?'} AND value = ${isPostgresDB() ? '$2' : '?'}`;
    await exec(sql, [enum_type, value]);
    return { success: true };
  }
}

export class RCPart {
  static async getAll(filters = {}) {
    let sql = `
      SELECT r.*, b.box_name, b.storage_id, s.location, 'rc_part' as source_type
      FROM rc_parts r
      LEFT JOIN containers b ON r.box_id = b.id
      LEFT JOIN locations s ON b.shelf_id = s.id
      WHERE 1=1
    `;
    const params = [];
    let paramCount = 1;
    const ph = () => isPostgresDB() ? `$${paramCount++}` : '?';
    const likeOp = isPostgresDB() ? 'ILIKE' : 'LIKE';

    if (filters.category_id && filters.category_id !== '') {
      sql += ` AND r.category_id = ${ph()}`;
      params.push(filters.category_id);
    }
    if (filters.box_id) {
      sql += ` AND r.box_id = ${ph()}`;
      params.push(filters.box_id);
    }
    if (filters.search) {
      sql += ` AND (r.company ${likeOp} ${ph()} OR r.model ${likeOp} ${ph()} OR r.item_code ${likeOp} ${ph()} OR b.storage_id ${likeOp} ${ph()} OR r.notes ${likeOp} ${ph()})`;
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
    }

    sql += ` ORDER BY r.company, r.model, r.item_code`;

    return await query(sql, params);
  }

  static async getById(id) {
    const sql = `SELECT r.*, b.box_name, b.storage_id, s.location
       FROM rc_parts r
       LEFT JOIN containers b ON r.box_id = b.id
       LEFT JOIN locations s ON b.shelf_id = s.id
       WHERE r.id = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [id]);
  }

  static async create(data) {
    const id = uuidv4();
    const { name, company, model, item_code, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `INSERT INTO rc_parts (id, name, company, model, item_code, box_id, category_id, quantity, notes, created_at, updated_at)
       VALUES (`;
    
    if (isPostgresDB()) {
      sql += `$1, $2, $3, $4, $5, $6, $7, $8, $9, ${now}, ${now})`;
    } else {
      sql += `?, ?, ?, ?, ?, ?, ?, ?, ?, ${now}, ${now})`;
    }
    
    await exec(sql, [id, name || null, company || null, model || null, item_code || 'RC Part', box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null]);
    return await RCPart.getById(id);
  }

  static async update(id, data) {
    const { name, company, model, item_code, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `UPDATE rc_parts SET name = `;
    
    if (isPostgresDB()) {
      sql += `$1, company = $2, model = $3, item_code = $4, box_id = $5, category_id = $6, quantity = $7, notes = $8, updated_at = ${now} WHERE id = $9`;
    } else {
      sql += `?, company = ?, model = ?, item_code = ?, box_id = ?, category_id = ?, quantity = ?, notes = ?, updated_at = ${now} WHERE id = ?`;
    }
    
    await exec(sql, [name || null, company || null, model || null, item_code || 'RC Part', box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null, id]);
    return await RCPart.getById(id);
  }

  static async delete(id) {
    const sql = `DELETE FROM rc_parts WHERE id = ${isPostgresDB() ? '$1' : '?'}`;
    await exec(sql, [id]);
    return { success: true };
  }

  static async getAllCombined(filters = {}) {
    const items = await Item.getAll(filters);
    const rcParts = await RCPart.getAll(filters);
    const screws = await Screw.getAll(filters);
    const nuts = await Nut.getAll(filters);
    const washersBearings = await WasherBearing.getAll(filters);
    const bearings = await Bearing.getAll(filters);
    const oilPastes = await OilPaste.getAll(filters);
    const batteries = await Battery.getAll(filters);
    const otherItems = await OtherItem.getAll(filters);
    const cables = await Cable.getAll(filters);
    
    debugLog(`[getAllCombined] items=${items.length}, rcParts=${rcParts.length}, screws=${screws.length}, nuts=${nuts.length}, washersBearings=${washersBearings.length}, bearings=${bearings.length}, oilPastes=${oilPastes.length}, batteries=${batteries.length}, otherItems=${otherItems.length}`);
    
    // Combine and format all types
    const combined = [
      ...items.map(i => ({
        ...i,
        source_type: 'item',
        display_name: i.name,
        display_company: null,
        display_model: null,
        display_code: null
      })),
      ...rcParts.map(r => ({
        ...r,
        id: r.id,
        source_type: 'rc_part',
        display_name: null,
        display_company: r.company,
        display_model: r.model,
        display_code: r.item_code,
        item_type: 'RC Parts'
      })),
      ...screws.map(s => ({
        ...s,
        id: s.id,
        source_type: 'screw',
        display_name: s.name,
        display_company: null,
        display_model: null,
        display_code: null,
        item_type: 'Screws'
      })),
      ...nuts.map(n => ({
        ...n,
        id: n.id,
        source_type: 'nut',
        display_name: n.name,
        display_company: null,
        display_model: null,
        display_code: null,
        item_type: 'Nuts'
      })),
      ...washersBearings.map(wb => ({
        ...wb,
        id: wb.id,
        source_type: 'washer_bearing',
        display_name: wb.name,
        display_company: null,
        display_model: null,
        display_code: null,
        item_type: 'Washers & Bearings'
      })),
      ...bearings.map(br => ({
        ...br,
        id: br.id,
        source_type: 'bearing',
        display_name: br.name,
        display_company: null,
        display_model: null,
        display_code: null,
        item_type: 'Bearings'
      })),
      ...oilPastes.map(op => ({
        ...op,
        id: op.id,
        source_type: 'oil_paste',
        display_name: op.name,
        display_company: null,
        display_model: null,
        display_code: null,
        item_type: 'Oils/Pastes'
      })),
      ...batteries.map(bat => ({
        ...bat,
        id: bat.id,
        source_type: 'battery',
        display_name: `${bat.company} ${bat.size}`,
        display_company: null,
        display_model: null,
        display_code: null,
        item_type: 'Batteries'
      })),
      ...otherItems.map(oi => ({
        ...oi,
        id: oi.id,
        source_type: 'other_item',
        display_name: oi.name,
        display_company: oi.company,
        display_model: oi.size,
        display_code: null,
        item_type: oi.item_type
      })),
      ...cables.map(c => ({
        ...c,
        source_type: 'cable',
        display_name: c.name,
        display_company: c.company,
        display_model: null,
        display_code: null,
        item_type: 'Cables'
      }))
    ];
    
    return combined;
  }
}

export class Screw {
  static async getAll(filters = {}) {
    let sql = `
      SELECT s.*, b.box_name, b.storage_id, sh.location, 'screw' as source_type
      FROM screws s
      LEFT JOIN containers b ON s.box_id = b.id
      LEFT JOIN locations sh ON b.shelf_id = sh.id
      WHERE 1=1
    `;
    const params = [];
    let paramCount = 1;
    const ph = () => isPostgresDB() ? `$${paramCount++}` : '?';
    const likeOp = isPostgresDB() ? 'ILIKE' : 'LIKE';

    if (filters.category_id && filters.category_id !== '') {
      sql += ` AND s.category_id = ${ph()}`;
      params.push(filters.category_id);
    }
    if (filters.box_id) {
      sql += ` AND s.box_id = ${ph()}`;
      params.push(filters.box_id);
    }
    if (filters.search) {
      sql += ` AND (s.name ${likeOp} ${ph()} OR s.size ${likeOp} ${ph()} OR s.length ${likeOp} ${ph()} OR s.head_type ${likeOp} ${ph()} OR s.drive_type ${likeOp} ${ph()} OR s.thread_type ${likeOp} ${ph()} OR s.color ${likeOp} ${ph()} OR s.material ${likeOp} ${ph()} OR b.storage_id ${likeOp} ${ph()} OR s.notes ${likeOp} ${ph()})`;
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
    }

    sql += ` ORDER BY s.size, s.length`;

    return await query(sql, params);
  }

  static async getById(id) {
    const sql = `SELECT s.*, b.box_name, b.storage_id, sh.location
       FROM screws s
       LEFT JOIN containers b ON s.box_id = b.id
       LEFT JOIN locations sh ON b.shelf_id = sh.id
       WHERE s.id = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [id]);
  }

  static async create(data) {
    const id = uuidv4();
    const { name, size, length, head_type, drive_type, thread_type, color, material, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `INSERT INTO screws (id, name, size, length, head_type, drive_type, thread_type, color, material, box_id, category_id, quantity, notes, created_at, updated_at)
       VALUES (`;
    
    if (isPostgresDB()) {
      sql += `$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, ${now}, ${now})`;
    } else {
      sql += `?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${now}, ${now})`;
    }
    
    await exec(sql, [id, name || null, size || null, length || null, head_type || null, drive_type || null, thread_type || null, color || null, material || null, box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null]);
    return await Screw.getById(id);
  }

  static async update(id, data) {
    const { name, size, length, head_type, drive_type, thread_type, color, material, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `UPDATE screws SET name = `;
    
    if (isPostgresDB()) {
      sql += `$1, size = $2, length = $3, head_type = $4, drive_type = $5, thread_type = $6, color = $7, material = $8, box_id = $9, category_id = $10, quantity = $11, notes = $12, updated_at = ${now} WHERE id = $13`;
    } else {
      sql += `?, size = ?, length = ?, head_type = ?, drive_type = ?, thread_type = ?, color = ?, material = ?, box_id = ?, category_id = ?, quantity = ?, notes = ?, updated_at = ${now} WHERE id = ?`;
    }
    
    await exec(sql, [name || null, size || null, length || null, head_type || null, drive_type || null, thread_type || null, color || null, material || null, box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null, id]);
    return await Screw.getById(id);
  }

  static async delete(id) {
    const sql = `DELETE FROM screws WHERE id = ${isPostgresDB() ? '$1' : '?'}`;
    await exec(sql, [id]);
    return { success: true };
  }
}

export class Nut {
  static async getAll(filters = {}) {
    let sql = `
      SELECT n.*, b.box_name, b.storage_id, sh.location, 'nut' as source_type
      FROM nuts n
      LEFT JOIN containers b ON n.box_id = b.id
      LEFT JOIN locations sh ON b.shelf_id = sh.id
      WHERE 1=1
    `;
    const params = [];
    let paramCount = 1;
    const ph = () => isPostgresDB() ? `$${paramCount++}` : '?';
    const likeOp = isPostgresDB() ? 'ILIKE' : 'LIKE';

    if (filters.category_id && filters.category_id !== '') {
      sql += ` AND n.category_id = ${ph()}`;
      params.push(filters.category_id);
    }
    if (filters.box_id) {
      sql += ` AND n.box_id = ${ph()}`;
      params.push(filters.box_id);
    }
    if (filters.search) {
      sql += ` AND (n.name ${likeOp} ${ph()} OR n.size ${likeOp} ${ph()} OR n.type ${likeOp} ${ph()} OR n.color ${likeOp} ${ph()} OR b.storage_id ${likeOp} ${ph()} OR n.notes ${likeOp} ${ph()})`;
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
    }

    sql += ` ORDER BY n.size, n.type`;

    return await query(sql, params);
  }

  static async getById(id) {
    const sql = `SELECT n.*, b.box_name, b.storage_id, sh.location
       FROM nuts n
       LEFT JOIN containers b ON n.box_id = b.id
       LEFT JOIN locations sh ON b.shelf_id = sh.id
       WHERE n.id = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [id]);
  }

  static async create(data) {
    const id = uuidv4();
    const { name, size, type, color, has_washer, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `INSERT INTO nuts (id, name, size, type, color, has_washer, box_id, category_id, quantity, notes, created_at, updated_at)
       VALUES (`;
    
    if (isPostgresDB()) {
      sql += `$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, ${now}, ${now})`;
    } else {
      sql += `?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${now}, ${now})`;
    }
    
    await exec(sql, [id, name || null, size || null, type || null, color || null, has_washer ? 1 : 0, box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null]);
    return await Nut.getById(id);
  }

  static async update(id, data) {
    const { name, size, type, color, has_washer, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `UPDATE nuts SET name = `;
    
    if (isPostgresDB()) {
      sql += `$1, size = $2, type = $3, color = $4, has_washer = $5, box_id = $6, category_id = $7, quantity = $8, notes = $9, updated_at = ${now} WHERE id = $10`;
    } else {
      sql += `?, size = ?, type = ?, color = ?, has_washer = ?, box_id = ?, category_id = ?, quantity = ?, notes = ?, updated_at = ${now} WHERE id = ?`;
    }
    
    await exec(sql, [name || null, size || null, type || null, color || null, has_washer ? 1 : 0, box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null, id]);
    return await Nut.getById(id);
  }

  static async delete(id) {
    const sql = `DELETE FROM nuts WHERE id = ${isPostgresDB() ? '$1' : '?'}`;
    await exec(sql, [id]);
    return { success: true };
  }
}

export class Bearing {
  static async getAll(filters = {}) {
    let sql = `
      SELECT b.*, bo.box_name, bo.storage_id, sh.location, 'bearing' as source_type
      FROM bearings b
      LEFT JOIN containers bo ON b.box_id = bo.id
      LEFT JOIN locations sh ON bo.shelf_id = sh.id
      WHERE 1=1
    `;
    const params = [];
    let paramCount = 1;
    const ph = () => isPostgresDB() ? `$${paramCount++}` : '?';
    const likeOp = isPostgresDB() ? 'ILIKE' : 'LIKE';

    if (filters.category_id && filters.category_id !== '') {
      sql += ` AND b.category_id = ${ph()}`;
      params.push(filters.category_id);
    }
    if (filters.box_id) {
      sql += ` AND b.box_id = ${ph()}`;
      params.push(filters.box_id);
    }
    if (filters.search) {
      sql += ` AND (b.name ${likeOp} ${ph()} OR b.type ${likeOp} ${ph()} OR b.seal_type ${likeOp} ${ph()} OR bo.storage_id ${likeOp} ${ph()} OR b.notes ${likeOp} ${ph()})`;
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
    }

    sql += ` ORDER BY b.type, b.name`;

    return await query(sql, params);
  }

  static async getById(id) {
    const sql = `SELECT b.*, bo.box_name, bo.storage_id, sh.location
       FROM bearings b
       LEFT JOIN containers bo ON b.box_id = bo.id
       LEFT JOIN locations sh ON bo.shelf_id = sh.id
       WHERE b.id = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [id]);
  }

  static async create(data) {
    const id = uuidv4();
    const { name, type, seal_type, id_inner, od, width, flanged, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `INSERT INTO bearings (id, name, type, seal_type, id_inner, od, width, flanged, box_id, category_id, quantity, notes, created_at, updated_at)
       VALUES (`;
    
    if (isPostgresDB()) {
      sql += `$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, ${now}, ${now})`;
    } else {
      sql += `?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${now}, ${now})`;
    }
    
    await exec(sql, [id, name || null, type || null, seal_type || null, id_inner || null, od || null, width || null, flanged ? 1 : 0, box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null]);
    return await Bearing.getById(id);
  }

  static async update(id, data) {
    const { name, type, seal_type, id_inner, od, width, flanged, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `UPDATE bearings SET name = `;
    
    if (isPostgresDB()) {
      sql += `$1, type = $2, seal_type = $3, id_inner = $4, od = $5, width = $6, flanged = $7, box_id = $8, category_id = $9, quantity = $10, notes = $11, updated_at = ${now} WHERE id = $12`;
    } else {
      sql += `?, type = ?, seal_type = ?, id_inner = ?, od = ?, width = ?, flanged = ?, box_id = ?, category_id = ?, quantity = ?, notes = ?, updated_at = ${now} WHERE id = ?`;
    }
    
    await exec(sql, [name || null, type || null, seal_type || null, id_inner || null, od || null, width || null, flanged ? 1 : 0, box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null, id]);
    return await Bearing.getById(id);
  }

  static async delete(id) {
    const sql = `DELETE FROM bearings WHERE id = ${isPostgresDB() ? '$1' : '?'}`;
    await exec(sql, [id]);
    return { success: true };
  }
}

export class OilPaste {
  static async getAll(filters = {}) {
    let sql = `
      SELECT o.*, bo.box_name, bo.storage_id, sh.location, 'oil_paste' as source_type
      FROM oil_pastes o
      LEFT JOIN containers bo ON o.box_id = bo.id
      LEFT JOIN locations sh ON bo.shelf_id = sh.id
      WHERE 1=1
    `;
    const params = [];
    let paramCount = 1;
    const ph = () => isPostgresDB() ? `$${paramCount++}` : '?';
    const likeOp = isPostgresDB() ? 'ILIKE' : 'LIKE';

    if (filters.category_id && filters.category_id !== '') {
      sql += ` AND o.category_id = ${ph()}`;
      params.push(filters.category_id);
    }
    if (filters.box_id) {
      sql += ` AND o.box_id = ${ph()}`;
      params.push(filters.box_id);
    }
    if (filters.search) {
      sql += ` AND (o.name ${likeOp} ${ph()} OR o.company ${likeOp} ${ph()} OR o.type ${likeOp} ${ph()} OR o.characteristic ${likeOp} ${ph()} OR bo.storage_id ${likeOp} ${ph()} OR o.notes ${likeOp} ${ph()})`;
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
    }

    sql += ` ORDER BY o.company, o.type, o.name`;

    try {
      const result = await query(sql, params);
      debugLog(`[OilPaste.getAll] Query result: ${result ? result.length : 0} rows`);
      if (result && result.length === 0) {
        debugLog(`[OilPaste.getAll] DEBUG - SQL: ${sql}`);
      }
      return result;
    } catch (error) {
      console.error(`[OilPaste.getAll] ERROR:`, error.message);
      throw error;
    }
  }

  static async getById(id) {
    const sql = `SELECT o.*, bo.box_name, bo.storage_id, sh.location
       FROM oil_pastes o
       LEFT JOIN containers bo ON o.box_id = bo.id
       LEFT JOIN locations sh ON bo.shelf_id = sh.id
       WHERE o.id = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [id]);
  }

  static async create(data) {
    const id = uuidv4();
    const { name, company, type, characteristic, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `INSERT INTO oil_pastes (id, name, company, type, characteristic, box_id, category_id, quantity, notes, created_at, updated_at)
       VALUES (`;
    
    if (isPostgresDB()) {
      sql += `$1, $2, $3, $4, $5, $6, $7, $8, $9, ${now}, ${now})`;
    } else {
      sql += `?, ?, ?, ?, ?, ?, ?, ?, ?, ${now}, ${now})`;
    }
    
    await exec(sql, [id, name || null, company || null, type || null, characteristic || null, box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null]);
    return await OilPaste.getById(id);
  }

  static async update(id, data) {
    const { name, company, type, characteristic, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `UPDATE oil_pastes SET name = `;
    
    if (isPostgresDB()) {
      sql += `$1, company = $2, type = $3, characteristic = $4, box_id = $5, category_id = $6, quantity = $7, notes = $8, updated_at = ${now} WHERE id = $9`;
    } else {
      sql += `?, company = ?, type = ?, characteristic = ?, box_id = ?, category_id = ?, quantity = ?, notes = ?, updated_at = ${now} WHERE id = ?`;
    }
    
    await exec(sql, [name || null, company || null, type || null, characteristic || null, box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null, id]);
    return await OilPaste.getById(id);
  }

  static async delete(id) {
    const sql = `DELETE FROM oil_pastes WHERE id = ${isPostgresDB() ? '$1' : '?'}`;
    await exec(sql, [id]);
    return { success: true };
  }
}

export class Battery {
  static async getAll(filters = {}) {
    let sql = `
      SELECT b.*, bo.box_name, bo.storage_id, sh.location, 'battery' as source_type
      FROM batteries b
      LEFT JOIN containers bo ON b.box_id = bo.id
      LEFT JOIN locations sh ON bo.shelf_id = sh.id
      WHERE 1=1
    `;
    const params = [];
    let paramCount = 1;
    const ph = () => isPostgresDB() ? `$${paramCount++}` : '?';
    const likeOp = isPostgresDB() ? 'ILIKE' : 'LIKE';

    if (filters.category_id && filters.category_id !== '') {
      sql += ` AND b.category_id = ${ph()}`;
      params.push(filters.category_id);
    }
    if (filters.box_id) {
      sql += ` AND b.box_id = ${ph()}`;
      params.push(filters.box_id);
    }
    if (filters.search) {
      sql += ` AND (b.size ${likeOp} ${ph()} OR b.company ${likeOp} ${ph()} OR b.model ${likeOp} ${ph()} OR b.type ${likeOp} ${ph()} OR bo.storage_id ${likeOp} ${ph()} OR b.notes ${likeOp} ${ph()})`;
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
    }

    sql += ` ORDER BY b.size, b.company, b.model, b.type`;

    try {
      const result = await query(sql, params);
      debugLog(`[Battery.getAll] Query result: ${result ? result.length : 0} rows`);
      if (result && result.length === 0) {
        debugLog(`[Battery.getAll] DEBUG - SQL: ${sql}`);
      }
      return result;
    } catch (error) {
      console.error(`[Battery.getAll] ERROR:`, error.message);
      throw error;
    }
  }

  static async getById(id) {
    const sql = `SELECT b.*, bo.box_name, bo.storage_id, sh.location
       FROM batteries b
       LEFT JOIN containers bo ON b.box_id = bo.id
       LEFT JOIN locations sh ON bo.shelf_id = sh.id
       WHERE b.id = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [id]);
  }

  static async create(data) {
    const id = uuidv4();
    const { size, company, model, type, expiration_date, mah, rechargeable, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `INSERT INTO batteries (id, size, company, model, type, expiration_date, mah, rechargeable, box_id, category_id, quantity, notes, created_at, updated_at)
       VALUES (`;
    
    if (isPostgresDB()) {
      sql += `$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, ${now}, ${now})`;
    } else {
      sql += `?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${now}, ${now})`;
    }
    
    // Ensure rechargeable is 0 or 1, not boolean
    let rechargeableValue;
    if (isPostgresDB()) {
      rechargeableValue = rechargeable ? true : false;  // PostgreSQL expects boolean
    } else {
      rechargeableValue = rechargeable ? 1 : 0;  // SQLite expects integer
    }
    
    await exec(sql, [id, size || null, company || null, model || null, type || null, expiration_date || null, mah || null, rechargeableValue, box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null]);
    return await Battery.getById(id);
  }

  static async update(id, data) {
    const { size, company, model, type, expiration_date, mah, rechargeable, box_id, category_id, quantity, notes } = data;
    const now = NOW();
    
    let sql = `UPDATE batteries SET size = `;
    
    if (isPostgresDB()) {
      sql += `$1, company = $2, model = $3, type = $4, expiration_date = $5, mah = $6, rechargeable = $7, box_id = $8, category_id = $9, quantity = $10, notes = $11, updated_at = ${now} WHERE id = $12`;
    } else {
      sql += `?, company = ?, model = ?, type = ?, expiration_date = ?, mah = ?, rechargeable = ?, box_id = ?, category_id = ?, quantity = ?, notes = ?, updated_at = ${now} WHERE id = ?`;
    }
    
    // Ensure rechargeable is 0 or 1, not boolean
    let rechargeableValue;
    if (isPostgresDB()) {
      rechargeableValue = rechargeable ? true : false;  // PostgreSQL expects boolean
    } else {
      rechargeableValue = rechargeable ? 1 : 0;  // SQLite expects integer
    }
    
    const params = [size || null, company || null, model || null, type || null, expiration_date || null, mah || null, rechargeableValue, box_id || null, category_id || null, integerQuantity(quantity ?? 0), notes || null, id];
    
    await exec(sql, params);
    return await Battery.getById(id);
  }

  static async delete(id) {
    const sql = `DELETE FROM batteries WHERE id = ${isPostgresDB() ? '$1' : '?'}`;
    await exec(sql, [id]);
    return { success: true };
  }
}

export class OtherItem {
  static async getAll(filters = {}) {
    let sql = `
      SELECT o.*, bo.box_name, bo.storage_id, sh.location, 'other_item' as source_type
      FROM other_items o
      LEFT JOIN containers bo ON o.box_id = bo.id
      LEFT JOIN locations sh ON bo.shelf_id = sh.id
      WHERE 1=1
    `;
    const params = [];
    let paramCount = 1;
    const ph = () => isPostgresDB() ? `$${paramCount++}` : '?';
    const likeOp = isPostgresDB() ? 'ILIKE' : 'LIKE';
    
    if (filters.category_id && filters.category_id !== '') {
      sql += ` AND o.category_id = ${ph()}`;
      params.push(filters.category_id);
    }
    if (filters.box_id) {
      sql += ` AND o.box_id = ${ph()}`;
      params.push(filters.box_id);
    }
    if (filters.search) {
      sql += ` AND (o.name ${likeOp} ${ph()} OR o.item_type ${likeOp} ${ph()} OR o.size ${likeOp} ${ph()} OR o.company ${likeOp} ${ph()} OR bo.storage_id ${likeOp} ${ph()} OR o.notes ${likeOp} ${ph()})`;
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
      params.push(`%${filters.search}%`);
    }
    
    sql += ` ORDER BY o.item_type, o.size`;
    return await query(sql, params);
  }

  static async getById(id) {
    const sql = `
      SELECT o.*, bo.box_name, bo.storage_id, sh.location, 'other_item' as source_type
      FROM other_items o
      LEFT JOIN containers bo ON o.box_id = bo.id
      LEFT JOIN locations sh ON bo.shelf_id = sh.id
      WHERE o.id = ${isPostgresDB() ? '$1' : '?'}
    `;
    return await queryOne(sql, [id]);
  }

  static async create(data) {
    const id = uuidv4();
    const now = NOW();
    const { item_type, size, name, company, quantity, box_id, category_id, notes } = data;
    
    const sql = `
      INSERT INTO other_items (id, item_type, size, name, company, quantity, box_id, category_id, notes, created_at, updated_at)
      VALUES (${isPostgresDB() ? '$1, $2, $3, $4, $5, $6, $7, $8, $9' : '?, ?, ?, ?, ?, ?, ?, ?, ?'}, ${now}, ${now})
    `;
    const params = [id, item_type || null, size || null, name || null, company || null, integerQuantity(quantity ?? 0), box_id || null, category_id || null, notes || null];
    await exec(sql, params);
    return await OtherItem.getById(id);
  }

  static async update(id, data) {
    const { item_type, size, name, company, quantity, box_id, category_id, notes } = data;
    const sql = `
      UPDATE other_items 
      SET item_type = ${isPostgresDB() ? '$1' : '?'}, 
          size = ${isPostgresDB() ? '$2' : '?'}, 
          name = ${isPostgresDB() ? '$3' : '?'},
          company = ${isPostgresDB() ? '$4' : '?'},
          quantity = ${isPostgresDB() ? '$5' : '?'}, 
          box_id = ${isPostgresDB() ? '$6' : '?'}, 
          category_id = ${isPostgresDB() ? '$7' : '?'}, 
          notes = ${isPostgresDB() ? '$8' : '?'}, 
          updated_at = ${NOW()}
      WHERE id = ${isPostgresDB() ? '$9' : '?'}
    `;
    const params = [item_type || null, size || null, name || null, company || null, integerQuantity(quantity ?? 0), box_id || null, category_id || null, notes || null, id];
    await exec(sql, params);
    return await OtherItem.getById(id);
  }

  static async delete(id) {
    const sql = `DELETE FROM other_items WHERE id = ${isPostgresDB() ? '$1' : '?'}`;
    await exec(sql, [id]);
    return { success: true };
  }
}

export class Cable {
  static FIELDS = ['name', 'cable_type', 'end_a', 'end_b', 'length', 'gauge', 'color', 'company'];

  static async getAll(filters = {}) {
    let sql = `
      SELECT c.*, b.box_name, b.storage_id, sh.location, 'cable' as source_type
      FROM cables c
      LEFT JOIN containers b ON c.box_id = b.id
      LEFT JOIN locations sh ON b.shelf_id = sh.id
      WHERE 1=1
    `;
    const params = [];
    let paramCount = 1;
    const ph = () => isPostgresDB() ? `$${paramCount++}` : '?';
    const likeOp = isPostgresDB() ? 'ILIKE' : 'LIKE';

    if (filters.category_id && filters.category_id !== '') {
      sql += ` AND c.category_id = ${ph()}`;
      params.push(filters.category_id);
    }
    if (filters.box_id) {
      sql += ` AND c.box_id = ${ph()}`;
      params.push(filters.box_id);
    }
    if (filters.search) {
      const columns = [...Cable.FIELDS.map((field) => `c.${field}`), 'b.storage_id', 'c.notes'];
      sql += ` AND (${columns.map((column) => `${column} ${likeOp} ${ph()}`).join(' OR ')})`;
      columns.forEach(() => params.push(`%${filters.search}%`));
    }

    sql += ` ORDER BY c.cable_type, c.end_a, c.end_b, c.length`;
    return await query(sql, params);
  }

  static async getById(id) {
    const sql = `SELECT c.*, b.box_name, b.storage_id, sh.location, 'cable' as source_type
       FROM cables c
       LEFT JOIN containers b ON c.box_id = b.id
       LEFT JOIN locations sh ON b.shelf_id = sh.id
       WHERE c.id = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [id]);
  }

  static values(data) {
    return [
      ...Cable.FIELDS.map((field) => data[field] || null),
      data.box_id || null, data.category_id || null, integerQuantity(data.quantity ?? 0), data.notes || null
    ];
  }

  static async create(data) {
    const id = uuidv4();
    const columns = ['id', ...Cable.FIELDS, 'box_id', 'category_id', 'quantity', 'notes'];
    const placeholders = columns.map((_, i) => isPostgresDB() ? `$${i + 1}` : '?').join(', ');
    await exec(
      `INSERT INTO cables (${columns.join(', ')}, created_at, updated_at) VALUES (${placeholders}, ${NOW()}, ${NOW()})`,
      [id, ...Cable.values(data)]
    );
    return await Cable.getById(id);
  }

  static async update(id, data) {
    const columns = [...Cable.FIELDS, 'box_id', 'category_id', 'quantity', 'notes'];
    const assignments = columns.map((column, i) => `${column} = ${isPostgresDB() ? `$${i + 1}` : '?'}`).join(', ');
    const idPlaceholder = isPostgresDB() ? `$${columns.length + 1}` : '?';
    await exec(`UPDATE cables SET ${assignments}, updated_at = ${NOW()} WHERE id = ${idPlaceholder}`, [...Cable.values(data), id]);
    return await Cable.getById(id);
  }

  static async delete(id) {
    await exec(`DELETE FROM cables WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [id]);
    return { success: true };
  }
}

export class WasherBearing {
  static async getAll(filters = {}) {
    let sql = `
      SELECT wb.*, c.name as category_name, b.box_name, b.storage_id, s.location, 'washer_bearing' as source_type
      FROM washers_bearings wb
      LEFT JOIN categories c ON wb.category_id = c.id
      LEFT JOIN containers b ON wb.box_id = b.id
      LEFT JOIN locations s ON b.shelf_id = s.id
      WHERE 1=1
    `;
    const params = [];
    let paramCount = 1;
    const ph = () => isPostgresDB() ? `$${paramCount++}` : '?';
    const likeOp = isPostgresDB() ? 'ILIKE' : 'LIKE';

    if (filters.category_id && filters.category_id !== '') {
      sql += ` AND wb.category_id = ${ph()}`;
      params.push(filters.category_id);
    }
    if (filters.box_id) {
      sql += ` AND wb.box_id = ${ph()}`;
      params.push(filters.box_id);
    }
    if (filters.wb_category) {
      sql += ` AND wb.category = ${ph()}`;
      params.push(filters.wb_category);
    }
    if (filters.subtype) {
      sql += ` AND wb.subtype = ${ph()}`;
      params.push(filters.subtype);
    }
    if (filters.search) {
      // Case-insensitive search: include category (Type), inner_diameter (ID), outer_diameter (OD), thickness
      const searchTerm = `%${filters.search}%`;
      const searchClause = `(wb.name ${likeOp} ${ph()} OR b.storage_id ${likeOp} ${ph()} OR wb.notes ${likeOp} ${ph()} OR wb.subtype ${likeOp} ${ph()} OR wb.category ${likeOp} ${ph()} OR CAST(wb.inner_diameter AS TEXT) ${likeOp} ${ph()} OR CAST(wb.outer_diameter AS TEXT) ${likeOp} ${ph()} OR CAST(wb.thickness AS TEXT) ${likeOp} ${ph()})`;
      sql += ` AND ${searchClause}`;
      // Push search terms - convert to UPPER case for case-insensitive matching in SQLite LIKE
      const upperSearchTerm = `%${filters.search.toUpperCase()}%`;
      for (let i = 0; i < 8; i++) {
        params.push(isPostgresDB() ? searchTerm : upperSearchTerm);
      }
    }

    sql += ` ORDER BY wb.name`;

    return await query(sql, params);
  }

  static async getById(id) {
    const sql = `SELECT wb.*, c.name as category_name, b.box_name, b.storage_id, s.location
       FROM washers_bearings wb
       LEFT JOIN categories c ON wb.category_id = c.id
       LEFT JOIN containers b ON wb.box_id = b.id
       LEFT JOIN locations s ON b.shelf_id = s.id
       WHERE wb.id = ${isPostgresDB() ? '$1' : '?'}`;

    const row = await queryOne(sql, [id]);
    return row;
  }

  static async create(data) {
    const id = uuidv4();
    const sql = `
      INSERT INTO washers_bearings (
        id, category, name, inner_diameter, outer_diameter, thickness, 
        subtype, material, quantity, box_id, category_id, notes, 
        created_at, updated_at
      ) VALUES (${isPostgresDB() ? '$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW()' : '?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime(\'now\'), datetime(\'now\')'}
      )`;

    const params = [
      id,
      data.category || 'Bearing',
      data.name,
      data.inner_diameter || data.id_inner || null,
      data.outer_diameter || data.od || null,
      data.thickness || data.width || null,
      data.subtype || data.type || null,
      data.material || null,
      integerQuantity(data.quantity ?? 0),
      data.box_id || null,
      data.category_id || null,
      data.notes || null
    ];

    await exec(sql, params);
    return await WasherBearing.getById(id);
  }

  static async update(id, data) {
    const updates = [];
    const params = [];
    let paramCount = 1;
    const ph = () => isPostgresDB() ? `$${paramCount++}` : '?';

    if (data.category) {
      updates.push(`category = ${ph()}`);
      params.push(data.category);
    }
    if (data.name !== undefined) {
      updates.push(`name = ${ph()}`);
      params.push(data.name);
    }
    if (data.inner_diameter !== undefined) {
      updates.push(`inner_diameter = ${ph()}`);
      params.push(data.inner_diameter);
    }
    if (data.id_inner !== undefined) {
      updates.push(`inner_diameter = ${ph()}`);
      params.push(data.id_inner);
    }
    if (data.outer_diameter !== undefined) {
      updates.push(`outer_diameter = ${ph()}`);
      params.push(data.outer_diameter);
    }
    if (data.od !== undefined) {
      updates.push(`outer_diameter = ${ph()}`);
      params.push(data.od);
    }
    if (data.thickness !== undefined) {
      updates.push(`thickness = ${ph()}`);
      params.push(data.thickness);
    }
    if (data.width !== undefined) {
      updates.push(`thickness = ${ph()}`);
      params.push(data.width);
    }
    if (data.subtype !== undefined) {
      updates.push(`subtype = ${ph()}`);
      params.push(data.subtype || null);
    }
    if (data.material !== undefined) {
      updates.push(`material = ${ph()}`);
      params.push(data.material || null);
    }
    if (data.quantity !== undefined) {
      updates.push(`quantity = ${ph()}`);
      params.push(integerQuantity(data.quantity));
    }
    if (data.box_id !== undefined) {
      updates.push(`box_id = ${ph()}`);
      params.push(data.box_id);
    }
    if (data.category_id !== undefined) {
      updates.push(`category_id = ${ph()}`);
      params.push(data.category_id);
    }
    if (data.notes) {
      updates.push(`notes = ${ph()}`);
      params.push(data.notes);
    }

    updates.push(`updated_at = ${isPostgresDB() ? 'NOW()' : "datetime('now')"}`);

    if (updates.length === 0) return await WasherBearing.getById(id);

    const sql = `UPDATE washers_bearings SET ${updates.join(', ')} WHERE id = ${ph()}`;
    params.push(id);

    await exec(sql, params);
    return await WasherBearing.getById(id);
  }

  static async delete(id) {
    const sql = `DELETE FROM washers_bearings WHERE id = ${isPostgresDB() ? '$1' : '?'}`;
    await exec(sql, [id]);
    return { success: true };
  }

  static parseBearingModel(name) {
    const result = {
      inner_diameter: null,
      outer_diameter: null,
      thickness: null,
      subtype: null,
      name: name
    };

    const sealTypes = ['RS', 'ZZ', 'OPEN', '2RS', 'METAL', 'RUBBER', 'RVF', 'VV', 'Z'];
    
    for (const seal of sealTypes) {
      if (name.toUpperCase().includes(seal)) {
        result.subtype = seal;
        break;
      }
    }

    const match = name.match(/^(\d)(\d)(\d)(\d)/);
    if (match) {
      const d = parseInt(match[1]) * 10;
      const D = parseInt(match[2]) * 10 + parseInt(match[3]);
      const B = parseInt(match[4]);
      result.inner_diameter = d;
      result.outer_diameter = D;
      result.thickness = B;
    }

    return result;
  }

  static parseWasherSize(size, name = '') {
    const result = {
      outer_diameter: null,
      inner_diameter: null,
      thickness: null,
      subtype: null,
      name: name || size
    };

    if (!size) return result;

    const nameUpper = (name || '').toUpperCase();
    if (nameUpper.includes('LOCKING')) {
      result.subtype = nameUpper.includes('TYPE 2') ? 'Locking type 2' : 'Locking';
    } else if (nameUpper.includes('NORMAL')) {
      result.subtype = 'Normal';
    }

    const sizeUpper = size.toUpperCase();
    
    const match = sizeUpper.match(/(\d+\.?\d*)\s*[Xx]\s*(\d+\.?\d*)\s*[Xx]\s*(\d+\.?\d*)/);
    if (match) {
      result.outer_diameter = parseFloat(match[1]);
      result.inner_diameter = parseFloat(match[2]);
      result.thickness = parseFloat(match[3]);
      return result;
    }

    const mMatch = sizeUpper.match(/M(\d+)/);
    if (mMatch) {
      const mSize = parseInt(mMatch[1]);
      const metricWasherSpecs = {
        2: { id: 2.2, od: 5, thickness: 0.3 },
        3: { id: 3.2, od: 7, thickness: 0.5 },
        4: { id: 4.3, od: 9, thickness: 0.8 },
        5: { id: 5.3, od: 10, thickness: 1 },
        6: { id: 6.4, od: 12, thickness: 1.6 },
        8: { id: 8.4, od: 16, thickness: 1.6 },
        10: { id: 10.5, od: 20, thickness: 2 },
        12: { id: 13, od: 24, thickness: 2.5 }
      };
      if (metricWasherSpecs[mSize]) {
        result.inner_diameter = metricWasherSpecs[mSize].id;
        result.outer_diameter = metricWasherSpecs[mSize].od;
        result.thickness = metricWasherSpecs[mSize].thickness;
      }
    }

    return result;
  }
}