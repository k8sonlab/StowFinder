import { v4 as uuidv4 } from 'uuid';
import { query, queryOne, exec, execTransaction, isPostgresDB } from '../db.js';

const ph = (n) => (isPostgresDB() ? `$${n}` : '?');
const NOW = () => (isPostgresDB() ? 'NOW()' : "datetime('now')");

export const TARGET_TYPES = ['shelf', 'box', 'photo', 'none'];
export const MAX_HOTSPOTS = 200;

// sql.js returns blobs as Uint8Array, pg as Buffer
const toBuffer = (value) => (Buffer.isBuffer(value) ? value : Buffer.from(value));

const PHOTO_COLUMNS = 'p.id, p.caption, p.mime_type, p.size_bytes, p.version, p.created_at, p.updated_at';

export class Photo {
  // Never loads the image column, so listing stays cheap
  static async getAll() {
    const rows = await query(`
      SELECT ${PHOTO_COLUMNS},
        (SELECT COUNT(*) FROM photo_hotspots h WHERE h.photo_id = p.id) AS hotspot_count
      FROM photos p
      ORDER BY p.created_at DESC, p.caption`);
    return rows.map((row) => ({ ...row, hotspot_count: Number(row.hotspot_count) }));
  }

  static async getById(id) {
    return await queryOne(`SELECT ${PHOTO_COLUMNS} FROM photos p WHERE p.id = ${ph(1)}`, [id]);
  }

  static async getImage(id) {
    const row = await queryOne(`SELECT mime_type, data FROM photos WHERE id = ${ph(1)}`, [id]);
    return row ? { mime_type: row.mime_type, data: toBuffer(row.data) } : null;
  }

  static async create({ caption, mime_type, data }) {
    const id = uuidv4();
    await exec(
      `INSERT INTO photos (id, caption, mime_type, size_bytes, version, data, created_at, updated_at)
       VALUES (${ph(1)}, ${ph(2)}, ${ph(3)}, ${ph(4)}, 1, ${ph(5)}, ${NOW()}, ${NOW()})`,
      [id, caption, mime_type, data.length, data]
    );
    return await Photo.getById(id);
  }

  static async updateCaption(id, caption) {
    await exec(`UPDATE photos SET caption = ${ph(1)}, updated_at = ${NOW()} WHERE id = ${ph(2)}`, [caption, id]);
    return await Photo.getById(id);
  }

  // Keeps the squares; the version number changes the ETag so browsers fetch the new picture
  static async replaceImage(id, { mime_type, data }) {
    await exec(
      `UPDATE photos SET mime_type = ${ph(1)}, size_bytes = ${ph(2)}, data = ${ph(3)}, version = version + 1, updated_at = ${NOW()} WHERE id = ${ph(4)}`,
      [mime_type, data.length, data, id]
    );
    return await Photo.getById(id);
  }

  // Foreign keys are not enforced by sql.js, so the squares are removed explicitly (and atomically)
  static async delete(id) {
    const existing = await Photo.getById(id);
    if (!existing) return false;
    await execTransaction([
      { sql: `DELETE FROM photo_hotspots WHERE photo_id = ${ph(1)}`, params: [id] },
      { sql: `DELETE FROM photos WHERE id = ${ph(1)}`, params: [id] }
    ]);
    return true;
  }
}

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

// Squares are stored as fractions (0-1) of the photo's width and height, so they survive resizing
export function validateHotspots(input) {
  if (!Array.isArray(input)) throw new Error('hotspots must be a list');
  if (input.length > MAX_HOTSPOTS) throw new Error(`A photo can have at most ${MAX_HOTSPOTS} squares`);
  return input.map((raw, index) => {
    const where = `Square ${index + 1}`;
    if (typeof raw !== 'object' || raw === null) throw new Error(`${where} is not valid`);
    const { x, y, w, h } = raw;
    if (![x, y, w, h].every(isNumber)) throw new Error(`${where} needs numeric x, y, w and h`);
    const EPS = 1e-6;
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 + EPS || y + h > 1 + EPS) {
      throw new Error(`${where} must lie inside the photo`);
    }
    const target_type = raw.target_type ?? 'none';
    if (!TARGET_TYPES.includes(target_type)) throw new Error(`${where} has an unknown link type`);
    const target_id = target_type === 'none' ? null : raw.target_id;
    if (target_type !== 'none' && (typeof target_id !== 'string' || target_id === '')) {
      throw new Error(`${where} needs something to link to`);
    }
    const label = raw.label === undefined || raw.label === null ? '' : String(raw.label).trim();
    if (label.length > 100) throw new Error(`${where} has a label longer than 100 characters`);
    return { x, y, w, h, target_type, target_id, label };
  });
}

const TARGET_TABLES = { shelf: 'locations', box: 'containers', photo: 'photos' };

export class Hotspot {
  // Each square with its link resolved to a name; `broken` means the shelf, box or photo no longer exists
  static async getForPhoto(photoId) {
    const rows = await query(`
      SELECT h.id, h.photo_id, h.x, h.y, h.w, h.h, h.target_type, h.target_id, h.label,
        s.shelf_code, b.storage_id, b.box_name, p.caption AS photo_caption
      FROM photo_hotspots h
      LEFT JOIN locations s ON h.target_type = 'shelf' AND s.id = h.target_id
      LEFT JOIN containers b ON h.target_type = 'box' AND b.id = h.target_id
      LEFT JOIN photos p ON h.target_type = 'photo' AND p.id = h.target_id
      WHERE h.photo_id = ${ph(1)}
      ORDER BY h.sort_order, h.created_at, h.id`, [photoId]);
    return rows.map((row) => {
      const target_name = { shelf: row.shelf_code, box: row.storage_id, photo: row.photo_caption }[row.target_type] ?? null;
      return {
        id: row.id,
        x: Number(row.x), y: Number(row.y), w: Number(row.w), h: Number(row.h),
        target_type: row.target_type,
        target_id: row.target_id,
        label: row.label,
        target_name,
        // Box squares carry their number so the client can open the items of just that box
        box_storage_id: row.target_type === 'box' ? row.storage_id : null,
        broken: row.target_type !== 'none' && target_name === null
      };
    });
  }

  // Replaces every square of the photo at once, so the editor can simply save what it shows
  static async replaceForPhoto(photoId, input) {
    const hotspots = validateHotspots(input);
    for (const hotspot of hotspots) {
      if (hotspot.target_type === 'none') continue;
      if (hotspot.target_type === 'photo' && hotspot.target_id === photoId) {
        throw new Error('A square cannot link to its own photo');
      }
      const table = TARGET_TABLES[hotspot.target_type];
      const found = await queryOne(`SELECT id FROM ${table} WHERE id = ${ph(1)}`, [hotspot.target_id]);
      if (!found) throw new Error(`The ${hotspot.target_type} a square links to does not exist`);
    }
    const statements = [{ sql: `DELETE FROM photo_hotspots WHERE photo_id = ${ph(1)}`, params: [photoId] }];
    hotspots.forEach((hotspot, index) => {
      statements.push({
        sql: `INSERT INTO photo_hotspots (id, photo_id, x, y, w, h, target_type, target_id, label, sort_order, created_at)
              VALUES (${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(ph).join(', ')}, ${NOW()})`,
        params: [uuidv4(), photoId, hotspot.x, hotspot.y, hotspot.w, hotspot.h, hotspot.target_type, hotspot.target_id, hotspot.label, index]
      });
    });
    await execTransaction(statements);
    return await Hotspot.getForPhoto(photoId);
  }

  // One square per shelf or box code (the smallest, i.e. most precise), for "show on photo" links:
  // [{ code: 'S02' | 'S02-B01', photo_id, hotspot_id }]
  static async locator() {
    const rows = await query(`
      SELECT h.id AS hotspot_id, h.photo_id, h.w, h.h, s.shelf_code, b.storage_id
      FROM photo_hotspots h
      LEFT JOIN locations s ON h.target_type = 'shelf' AND s.id = h.target_id
      LEFT JOIN containers b ON h.target_type = 'box' AND b.id = h.target_id
      WHERE h.target_type IN ('shelf', 'box')
      ORDER BY h.created_at, h.id`);
    const best = new Map();
    for (const row of rows) {
      const code = row.shelf_code || row.storage_id;
      if (!code) continue;
      const area = Number(row.w) * Number(row.h);
      if (!best.has(code) || area < best.get(code).area) {
        best.set(code, { code, photo_id: row.photo_id, hotspot_id: row.hotspot_id, area });
      }
    }
    return [...best.values()].map(({ area, ...rest }) => rest);
  }

  // Which photos show this shelf, box or photo (used for "show on photo")
  static async findByTarget(targetType, targetId) {
    if (!['shelf', 'box', 'photo'].includes(targetType)) throw new Error('Unknown target type');
    const rows = await query(`
      SELECT h.id AS hotspot_id, h.photo_id, h.x, h.y, h.w, h.h, h.label, p.caption AS photo_caption
      FROM photo_hotspots h JOIN photos p ON p.id = h.photo_id
      WHERE h.target_type = ${ph(1)} AND h.target_id = ${ph(2)}
      ORDER BY (h.w * h.h) ASC, p.caption`, [targetType, targetId]);
    return rows.map((row) => ({ ...row, x: Number(row.x), y: Number(row.y), w: Number(row.w), h: Number(row.h) }));
  }
}
