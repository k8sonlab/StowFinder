import { v4 as uuidv4 } from 'uuid';
import { query, queryOne, exec, execTransaction, isPostgresDB } from '../db.js';
import { ApiError, isValidId } from './customCategories.js';

const mark = (index) => (isPostgresDB() ? `$${index}` : '?');

const cleanCode = (value) => {
  const code = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z]$/.test(code)) throw new ApiError('The code must be a single letter from A to Z.');
  return code;
};

const cleanName = (value) => {
  const name = String(value ?? '').trim();
  if (!name) throw new ApiError('The type needs a name.');
  if (name.length > 100) throw new ApiError('The name can be at most 100 characters.');
  return name;
};

export class ContainerType {
  static async getAll() {
    return await query(`SELECT t.*, (SELECT COUNT(*) FROM containers c WHERE c.type_id = t.id) AS container_count
      FROM container_types t ORDER BY t.sort_order, t.code`);
  }

  static async getById(id) {
    if (!isValidId(id)) return null;
    return await queryOne(`SELECT * FROM container_types WHERE id = ${mark(1)}`, [id]);
  }

  // The type new containers get when none is chosen: the first one in the list
  static async getDefault() {
    return await queryOne('SELECT * FROM container_types ORDER BY sort_order, code LIMIT 1');
  }

  static async create({ code, name }) {
    const cleanedCode = cleanCode(code);
    const cleanedName = cleanName(name);
    if (await queryOne(`SELECT id FROM container_types WHERE code = ${mark(1)}`, [cleanedCode])) {
      throw new ApiError(`The letter ${cleanedCode} is already used by another type.`, 409);
    }
    const last = await queryOne('SELECT MAX(sort_order) AS max FROM container_types');
    const id = uuidv4();
    await exec(`INSERT INTO container_types (id, code, name, sort_order) VALUES (${[1, 2, 3, 4].map(mark).join(', ')})`,
      [id, cleanedCode, cleanedName, (Number(last?.max) || 0) + 1]);
    return await ContainerType.getById(id);
  }

  // Changing the letter only affects containers created afterwards: existing IDs are printed on labels
  static async update(id, { code, name }) {
    const type = await ContainerType.getById(id);
    if (!type) throw new ApiError('Container type not found', 404);
    const cleanedCode = code === undefined ? type.code : cleanCode(code);
    const cleanedName = name === undefined ? type.name : cleanName(name);
    const clash = await queryOne(`SELECT id FROM container_types WHERE code = ${mark(1)} AND id <> ${mark(2)}`, [cleanedCode, id]);
    if (clash) throw new ApiError(`The letter ${cleanedCode} is already used by another type.`, 409);
    await exec(`UPDATE container_types SET code = ${mark(1)}, name = ${mark(2)} WHERE id = ${mark(3)}`, [cleanedCode, cleanedName, id]);
    return await ContainerType.getById(id);
  }

  static async remove(id) {
    const type = await ContainerType.getById(id);
    if (!type) throw new ApiError('Container type not found', 404);
    const total = await queryOne('SELECT COUNT(*) AS count FROM container_types');
    if (Number(total?.count) <= 1) throw new ApiError('At least one container type must remain.', 409);
    const used = await queryOne(`SELECT COUNT(*) AS count FROM containers WHERE type_id = ${mark(1)}`, [id]);
    if (Number(used?.count) > 0) {
      throw new ApiError(`${used.count} ${Number(used.count) === 1 ? 'container uses' : 'containers use'} this type. Change their type first.`, 409);
    }
    await exec(`DELETE FROM container_types WHERE id = ${mark(1)}`, [id]);
    return { id };
  }

  // ids = every type id in the wanted order
  static async reorder(ids) {
    const all = await query('SELECT id FROM container_types');
    const known = new Set(all.map((row) => row.id));
    if (!Array.isArray(ids) || ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
      throw new ApiError('Send every container type exactly once.');
    }
    await execTransaction(ids.map((id, index) => ({ sql: `UPDATE container_types SET sort_order = ${mark(1)} WHERE id = ${mark(2)}`, params: [index, id] })));
    return await ContainerType.getAll();
  }
}
