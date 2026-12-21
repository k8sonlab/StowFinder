import { query, queryOne, exec, execTransaction, isPostgresDB } from '../db.js';
import { v4 as uuidv4 } from 'uuid';
import { ensureNameFields } from '../migrations/nameFields.js';
import { ApiError, CategoryField, Entry, isValidId, withDefinitionLock } from './customCategories.js';
import { ContainerType } from './containerTypes.js';

const NOW = () => isPostgresDB() ? 'NOW()' : "datetime('now')";

// The per-kind tables of StowFinder 1.x: nothing reads them any more, but their rows may still reference a category
const OLD_ITEM_TABLES = ['items', 'rc_parts', 'screws', 'nuts', 'bearings', 'washers_bearings', 'oil_pastes', 'batteries', 'other_items', 'cables'];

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
    await withDefinitionLock(() => ensureNameFields({ categoryId: id }));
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
        // The old 1.x tables still point at their category (a foreign key on PostgreSQL); let go of it first
        ...OLD_ITEM_TABLES.map((table) => ({ sql: `UPDATE ${table} SET category_id = NULL WHERE category_id = ${mark}`, params: [id] })),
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
const BOX_TYPE_COLUMNS = 't.code AS type_code, t.name AS type_name';

export class Box {
  static async getAll() {
    const sql = `SELECT b.*, ${BOX_ITEM_COUNT}, ${BOX_TYPE_COLUMNS}, s.shelf_code, s.location FROM containers b LEFT JOIN locations s ON b.shelf_id = s.id LEFT JOIN container_types t ON b.type_id = t.id ORDER BY b.storage_id`;
    return await query(sql);
  }

  static async getByShelfId(shelf_id) {
    const sql = `SELECT b.*, ${BOX_ITEM_COUNT}, ${BOX_TYPE_COLUMNS}, s.shelf_code FROM containers b LEFT JOIN locations s ON b.shelf_id = s.id LEFT JOIN container_types t ON b.type_id = t.id WHERE b.shelf_id = ${isPostgresDB() ? '$1' : '?'} ORDER BY b.storage_id`;
    return await query(sql, [shelf_id]);
  }

  static async create(shelf_id, storage_id = null, box_name = '', box_type = '', type_id = null) {
    // The type decides the letter of a new ID; without one the first type of the list (Boxes) is used
    const type = type_id ? await ContainerType.getById(type_id) : await ContainerType.getDefault();
    if (!type) throw new Error('Container type not found');
    // If storage_id not provided, auto-generate based on shelf
    let finalStorageId = storage_id;
    let finalBoxName = box_name;
    
    if (!finalStorageId) {
      // Get shelf info
      const shelf = await Shelf.getById(shelf_id);
      if (!shelf) throw new Error('Location not found');
      
      finalStorageId = await Box.nextStorageId(shelf, type.code);
      finalBoxName = finalBoxName || finalStorageId;
    }
    
    // Check if box already exists
    const existing = await Box.getByStorageId(finalStorageId);
    if (existing) return existing;

    const id = uuidv4();
    const now = NOW();
    const sql = `INSERT INTO containers (id, shelf_id, storage_id, box_name, box_type, type_id, created_at) VALUES (${isPostgresDB() ? '$1, $2, $3, $4, $5, $6' : '?, ?, ?, ?, ?, ?'}, ${now})`;
    await exec(sql, [id, shelf_id, finalStorageId, finalBoxName, box_type, type.id]);
    return { id, shelf_id, storage_id: finalStorageId, box_name: finalBoxName, box_type, type_id: type.id, type_code: type.code, type_name: type.name };
  }

  static async getByStorageId(storage_id) {
    const sql = `SELECT * FROM containers WHERE storage_id = ${isPostgresDB() ? '$1' : '?'}`;
    return await queryOne(sql, [storage_id]);
  }

  // type_id changes the type. With rename_id the container also gets a new ID with the letter of the new type (its printed
  // label and sticker must then be redone); without it the ID stays as it is.
  static async update(id, { box_name = '', box_type = '', type_id = null, rename_id = false }) {
    if (!isValidId(id)) return null;
    const ph = (n) => (isPostgresDB() ? `$${n}` : '?');
    const current = await queryOne(`SELECT * FROM containers WHERE id = ${ph(1)}`, [id]);
    if (!current) return null;
    let newType = null;
    if (type_id && type_id !== current.type_id) {
      newType = await ContainerType.getById(type_id);
      if (!newType) throw new Error('Container type not found');
    }
    if (newType && rename_id) {
      const shelf = await Shelf.getById(current.shelf_id);
      // An ID that already carries the new letter (the type was tagged first, the ID renamed after) stays
      const storage_id = current.storage_id.startsWith(`${shelf.shelf_code}-${newType.code}`)
        ? current.storage_id
        : await Box.nextStorageId(shelf, newType.code);
      // Keep an automatic name in step with the ID; a name somebody typed is left alone
      const name = !box_name || box_name === current.storage_id ? storage_id : box_name;
      await exec(`UPDATE containers SET box_name = ${ph(1)}, box_type = ${ph(2)}, type_id = ${ph(3)}, storage_id = ${ph(4)} WHERE id = ${ph(5)}`, [name, box_type, newType.id, storage_id, id]);
    } else if (newType) {
      await exec(`UPDATE containers SET box_name = ${ph(1)}, box_type = ${ph(2)}, type_id = ${ph(3)} WHERE id = ${ph(4)}`, [box_name, box_type, newType.id, id]);
    } else {
      await exec(`UPDATE containers SET box_name = ${ph(1)}, box_type = ${ph(2)} WHERE id = ${ph(3)}`, [box_name, box_type, id]);
    }
    return await Box.getWithShelf(id);
  }

  // Lowest free number on a shelf for a type letter: B01, B03 exist -> B02; B01..B03 exist -> B04
  static async nextStorageId(shelf, code = 'B') {
    let n = 1;
    for (;;) {
      const candidate = `${shelf.shelf_code}-${code}${String(n).padStart(2, '0')}`;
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

    const type = box.type_id ? await ContainerType.getById(box.type_id) : null;
    const storage_id = await Box.nextStorageId(shelf, type?.code || 'B');

    // Keep auto-generated names in sync with the new number; custom names are left alone
    const box_name = !box.box_name || box.box_name === box.storage_id ? storage_id : box.box_name;
    await exec(
      `UPDATE containers SET shelf_id = ${ph(1)}, storage_id = ${ph(2)}, box_name = ${ph(3)} WHERE id = ${ph(4)}`,
      [shelf.id, storage_id, box_name, id]
    );
    return await Box.getWithShelf(id);
  }

  // The ID the next container of this type would get on this location, for the preview in the form
  static async nextId(shelf_id, type_id = null) {
    const shelf = isValidId(shelf_id) ? await Shelf.getById(shelf_id) : null;
    if (!shelf) throw new Error('Location not found');
    const type = type_id ? await ContainerType.getById(type_id) : await ContainerType.getDefault();
    if (!type) throw new Error('Container type not found');
    return { storage_id: await Box.nextStorageId(shelf, type.code) };
  }

  static async getWithShelf(id) {
    return await queryOne(`SELECT b.*, ${BOX_TYPE_COLUMNS}, s.shelf_code, s.location FROM containers b LEFT JOIN locations s ON b.shelf_id = s.id LEFT JOIN container_types t ON b.type_id = t.id WHERE b.id = ${isPostgresDB() ? '$1' : '?'}`, [id]);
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
