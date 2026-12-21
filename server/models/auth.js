import { v4 as uuidv4 } from 'uuid';
import { query, queryOne, exec, isPostgresDB } from '../db.js';

const ph = (n) => (isPostgresDB() ? `$${n}` : '?');
const NOW = () => (isPostgresDB() ? 'NOW()' : "datetime('now')");

export const ROLES = ['read', 'write', 'admin'];
const USER_COLUMNS = 'id, username, display_name, role, disabled, created_at, last_login_at';

const NO_USER = '00000000-0000-0000-0000-000000000000';
const publicUser = (row) => row && { ...row, disabled: Boolean(Number(row.disabled)) };

export class User {
  static async getAll() {
    return (await query(`SELECT ${USER_COLUMNS} FROM users ORDER BY username`)).map(publicUser);
  }

  static async getById(id) {
    return publicUser(await queryOne(`SELECT ${USER_COLUMNS} FROM users WHERE id = ${ph(1)}`, [id]));
  }

  static async getByUsername(username) {
    return await queryOne(`SELECT * FROM users WHERE username = ${ph(1)}`, [username]);
  }

  static async create({ username, password_hash, role }) {
    const id = uuidv4();
    await exec(
      `INSERT INTO users (id, username, password_hash, role, disabled, created_at, updated_at)
       VALUES (${ph(1)}, ${ph(2)}, ${ph(3)}, ${ph(4)}, 0, ${NOW()}, ${NOW()})`,
      [id, username, password_hash, role]
    );
    return await User.getById(id);
  }

  static async update(id, { role, disabled, password_hash, display_name }) {
    const sets = [];
    const params = [];
    const add = (column, value) => { params.push(value); sets.push(`${column} = ${ph(params.length)}`); };
    if (role !== undefined) add('role', role);
    if (disabled !== undefined) add('disabled', disabled ? 1 : 0);
    if (password_hash !== undefined) add('password_hash', password_hash);
    if (display_name !== undefined) add('display_name', display_name);
    if (sets.length) {
      params.push(id);
      await exec(`UPDATE users SET ${sets.join(', ')}, updated_at = ${NOW()} WHERE id = ${ph(params.length)}`, params);
    }
    return await User.getById(id);
  }

  static async touchLogin(id) {
    await exec(`UPDATE users SET last_login_at = ${NOW()} WHERE id = ${ph(1)}`, [id]);
  }

  static async delete(id) {
    await exec(`DELETE FROM sessions WHERE user_id = ${ph(1)}`, [id]);
    await exec(`DELETE FROM user_identities WHERE user_id = ${ph(1)}`, [id]);
    await exec(`DELETE FROM users WHERE id = ${ph(1)}`, [id]);
  }

  static async count() {
    return Number((await queryOne('SELECT COUNT(*) AS n FROM users')).n);
  }

  // Admins who can actually sign in
  static async countActiveAdmins(excludingId = null) {
    const row = await queryOne(
      `SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0 AND password_hash IS NOT NULL AND id <> ${ph(1)}`,
      [excludingId ?? NO_USER]
    );
    return Number(row.n);
  }
}

export class Session {
  static async create({ idHash, userId, expiresAt, userAgent }) {
    await exec(
      `INSERT INTO sessions (id, user_id, expires_at, created_at, user_agent) VALUES (${ph(1)}, ${ph(2)}, ${ph(3)}, ${NOW()}, ${ph(4)})`,
      [idHash, userId, expiresAt, userAgent ?? null]
    );
  }

  // The session together with its user, in one round trip
  static async find(idHash) {
    const row = await queryOne(
      `SELECT s.id AS session_id, s.expires_at, u.id, u.username, u.display_name, u.role, u.disabled
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ${ph(1)}`,
      [idHash]
    );
    return row && { ...row, expires_at: Number(row.expires_at), disabled: Boolean(Number(row.disabled)) };
  }

  static async extend(idHash, expiresAt) {
    await exec(`UPDATE sessions SET expires_at = ${ph(1)} WHERE id = ${ph(2)}`, [expiresAt, idHash]);
  }

  static async delete(idHash) {
    await exec(`DELETE FROM sessions WHERE id = ${ph(1)}`, [idHash]);
  }

  static async deleteForUser(userId, exceptIdHash = '') {
    await exec(`DELETE FROM sessions WHERE user_id = ${ph(1)} AND id <> ${ph(2)}`, [userId, exceptIdHash]);
  }

  static async deleteExpired(now = Date.now()) {
    await exec(`DELETE FROM sessions WHERE expires_at < ${ph(1)}`, [now]);
  }
}

// Full control is the default, so an existing installation behaves exactly as before until login is turned on
// A sign-in with an outside provider (Google) that belongs to one account
export class Identity {
  static async find(issuer, subject) {
    return await queryOne(`SELECT * FROM user_identities WHERE issuer = ${ph(1)} AND subject = ${ph(2)}`, [issuer, subject]);
  }

  static async forUser(userId, issuer) {
    return await queryOne(`SELECT id, email, created_at FROM user_identities WHERE user_id = ${ph(1)} AND issuer = ${ph(2)}`, [userId, issuer]);
  }

  static async emailsByUser(issuer) {
    const rows = await query(`SELECT user_id, email FROM user_identities WHERE issuer = ${ph(1)}`, [issuer]);
    return new Map(rows.map((row) => [row.user_id, row.email || '']));
  }

  static async link({ userId, issuer, subject, email }) {
    await exec(
      `INSERT INTO user_identities (id, user_id, issuer, subject, email, created_at) VALUES (${ph(1)}, ${ph(2)}, ${ph(3)}, ${ph(4)}, ${ph(5)}, ${NOW()})`,
      [uuidv4(), userId, issuer, subject, email ?? null]
    );
  }

  static async unlink(userId, issuer) {
    await exec(`DELETE FROM user_identities WHERE user_id = ${ph(1)} AND issuer = ${ph(2)}`, [userId, issuer]);
  }
}

export const SETTING_DEFAULTS = { login_enabled: 'false', anonymous_access: 'admin' };

export class AppSettings {
  static async getAll() {
    const rows = await query('SELECT key, value FROM app_settings');
    const values = { ...SETTING_DEFAULTS, ...Object.fromEntries(rows.map((row) => [row.key, row.value])) };
    return { login_enabled: values.login_enabled === 'true', anonymous_access: values.anonymous_access };
  }

  static async set(key, value) {
    await exec(`DELETE FROM app_settings WHERE key = ${ph(1)}`, [key]);
    await exec(`INSERT INTO app_settings (key, value) VALUES (${ph(1)}, ${ph(2)})`, [key, String(value)]);
  }
}
