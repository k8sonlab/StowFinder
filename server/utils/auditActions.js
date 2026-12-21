// What is audited, in one place. Each entry matches a request by method and path and says what to record.
// Only IDs, names and field NAMES are recorded: never notes, photo bytes, backup contents or other free text.
const text = (value, length = 200) => (typeof value === 'string' ? value.slice(0, length) : undefined);
const object = (value) => (value && typeof value === 'object' && !Buffer.isBuffer(value) && !Array.isArray(value) ? value : {});
const fieldNames = (body) => Object.keys(object(body)).filter((key) => !['notes', 'parameters'].includes(key)).sort();
const forced = (req) => ['true', '1'].includes(String(req.query?.force));
const decode = (value) => { try { return decodeURIComponent(value); } catch { return value; } };

const sourceTypeOf = (req) => text(req.query?.source_type) ?? text(object(req.body).source_type) ?? text(object(req.body).item_type);

// [method, path pattern, action, resource, details(req, responseBody, match)]
// The first group of the pattern is the id of the thing acted on (when there is one).
export const AUDIT_ACTIONS = [
  ['POST', /^\/api\/items$/, 'item.create', 'item', (req) => ({ source_type: sourceTypeOf(req), name: text(object(req.body).name), quantity: object(req.body).quantity })],
  ['PATCH', /^\/api\/items\/([^/]+)\/quantity$/, 'item.quantity_change', 'item', (req) => ({ source_type: text(object(req.body).source_type), from: object(req.body).expected_quantity, to: object(req.body).quantity })],
  ['PUT', /^\/api\/items\/([^/]+)$/, 'item.update', 'item', (req) => ({ source_type: sourceTypeOf(req), changed_fields: fieldNames(req.body) })],
  ['DELETE', /^\/api\/items\/([^/]+)$/, 'item.delete', 'item', (req) => ({ source_type: sourceTypeOf(req) })],

  ['POST', /^\/api\/categories$/, 'category.create', 'category', (req) => ({ name: text(object(req.body).name) })],
  ['PUT', /^\/api\/categories\/([^/]+)$/, 'category.update', 'category', (req) => ({ changed_fields: fieldNames(req.body) })],
  ['DELETE', /^\/api\/categories\/([^/]+)$/, 'category.delete', 'category', (req) => ({ force: forced(req) })],
  ['POST', /^\/api\/categories\/([^/]+)\/move\/preview$/, 'category.move_preview', 'category', (req) => ({ target_id: text(object(req.body).target_id) })],
  ['POST', /^\/api\/categories\/([^/]+)\/move$/, 'category.move', 'category', (req, body) => ({ target_id: text(object(req.body).target_id), moved: object(body).moved, deleted_source: object(body).deleted_source })],
  ['POST', /^\/api\/categories\/([^/]+)\/fields$/, 'field.create', 'category', (req) => ({ key: text(object(req.body).key), label: text(object(req.body).label), type: text(object(req.body).type, 20) })],
  ['PUT', /^\/api\/fields\/options\/([^/]+)$/, 'field_option.update', 'field_option', (req) => ({ changed_fields: fieldNames(req.body) })],
  ['DELETE', /^\/api\/fields\/options\/([^/]+)$/, 'field_option.delete', 'field_option', (req) => ({ force: forced(req) })],
  ['POST', /^\/api\/fields\/([^/]+)\/options$/, 'field_option.create', 'field', (req) => ({ value: text(object(req.body).value) })],
  ['PUT', /^\/api\/fields\/([^/]+)$/, 'field.update', 'field', (req) => ({ changed_fields: fieldNames(req.body) })],
  ['POST', /^\/api\/fields\/([^/]+)\/migrate-delete$/, 'field.migrate_delete', 'field', (req) => ({ to_notes: object(req.body).to_notes === true, target_field_id: text(object(req.body).target_field_id) })],
  ['DELETE', /^\/api\/fields\/([^/]+)$/, 'field.delete', 'field', (req) => ({ force: forced(req) })],

  ['POST', /^\/api\/entries$/, 'entry.create', 'entry', (req) => ({ category_id: text(object(req.body).category_id), quantity: object(req.body).quantity })],
  ['PATCH', /^\/api\/entries\/([^/]+)\/quantity$/, 'entry.quantity_change', 'entry', (req) => ({ from: object(req.body).expected_quantity, to: object(req.body).quantity })],
  ['PUT', /^\/api\/entries\/([^/]+)$/, 'entry.update', 'entry', (req) => ({ changed_fields: fieldNames(req.body), changed_values: Object.keys(object(object(req.body).values)).sort() })],
  ['DELETE', /^\/api\/entries\/([^/]+)$/, 'entry.delete', 'entry', () => ({})],

  ['POST', /^\/api\/locations\/shelves$/, 'shelf.create', 'shelf', (req) => ({ shelf_code: text(object(req.body).shelf_code) })],
  ['PUT', /^\/api\/locations\/shelves\/([^/]+)\/move-boxes$/, 'shelf.move_boxes', 'shelf', (req) => ({ to_shelf_id: text(object(req.body).shelf_id) })],
  ['PUT', /^\/api\/locations\/shelves\/([^/]+)$/, 'shelf.update', 'shelf', (req) => ({ new_shelf_code: text(object(req.body).shelf_code), changed_fields: fieldNames(req.body) })],
  ['DELETE', /^\/api\/locations\/shelves\/([^/]+)$/, 'shelf.delete', 'shelf', () => ({})],
  ['POST', /^\/api\/locations\/boxes$/, 'box.create', 'box', (req) => ({ shelf_id: text(object(req.body).shelf_id) })],
  ['PUT', /^\/api\/locations\/boxes\/([^/]+)\/move$/, 'box.move', 'box', (req) => ({ to_shelf_id: text(object(req.body).shelf_id) })],
  ['PUT', /^\/api\/locations\/boxes\/([^/]+)$/, 'box.update', 'box', (req) => ({ changed_fields: fieldNames(req.body) })],
  ['DELETE', /^\/api\/locations\/boxes\/([^/]+)$/, 'box.delete', 'box', () => ({})],

  ['POST', /^\/api\/enums\/type\/([^/]+)\/value$/, 'enum.create', 'enum', (req, body, match) => ({ enum_type: decode(match[1]), value: text(object(req.body).value) })],
  ['DELETE', /^\/api\/enums\/type\/([^/]+)\/value\/(.+)$/, 'enum.delete', 'enum', (req, body, match) => ({ enum_type: decode(match[1]), value: text(decode(match[2])) })],

  ['POST', /^\/api\/photos$/, 'photo.upload', 'photo', (req, body) => ({ caption: text(req.query?.caption), size_bytes: object(body).size_bytes })],
  ['PUT', /^\/api\/photos\/([^/]+)\/image$/, 'photo.replace_image', 'photo', (req, body) => ({ size_bytes: object(body).size_bytes })],
  ['PUT', /^\/api\/photos\/([^/]+)\/hotspots$/, 'photo.save_squares', 'photo', (req) => ({ squares: Array.isArray(object(req.body).hotspots) ? object(req.body).hotspots.length : undefined })],
  ['PUT', /^\/api\/photos\/([^/]+)$/, 'photo.rename', 'photo', (req) => ({ caption: text(object(req.body).caption) })],
  ['DELETE', /^\/api\/photos\/([^/]+)$/, 'photo.delete', 'photo', () => ({})],

  // Accounts and access. Passwords are never recorded, only that a field was changed.
  ['POST', /^\/api\/auth\/login$/, 'auth.login', 'session', (req) => ({ username: text(object(req.body).username, 64) })],
  ['POST', /^\/api\/auth\/logout$/, 'auth.logout', 'session', () => ({})],
  ['PUT', /^\/api\/auth\/profile$/, 'auth.profile_change', 'user', () => ({})],
  ['POST', /^\/api\/auth\/password$/, 'auth.password_change', 'user', () => ({})],
  ['POST', /^\/api\/users$/, 'user.create', 'user', (req) => ({ username: text(object(req.body).username, 64), role: text(object(req.body).role, 10) })],
  ['PUT', /^\/api\/users\/([^/]+)$/, 'user.update', 'user', (req) => ({ changed_fields: fieldNames(req.body), role: text(object(req.body).role, 10), disabled: object(req.body).disabled })],
  ['DELETE', /^\/api\/users\/([^/]+)$/, 'user.delete', 'user', () => ({})],
  ['DELETE', /^\/api\/users\/([^/]+)\/identity$/, 'user.unlink_google', 'user', () => ({})],
  ['DELETE', /^\/api\/auth\/oidc\/link$/, 'auth.oidc_unlink', 'user', () => ({})],
  ['PUT', /^\/api\/settings$/, 'settings.update', 'settings', (req) => ({ login_enabled: object(req.body).login_enabled, anonymous_access: text(object(req.body).anonymous_access, 10) })],

  // Reading the whole database out is audited too
  ['GET', /^\/api\/backup$/, 'backup.download', 'backup', (req) => ({ include_accounts: req.query?.accounts === '1' })],
  ['POST', /^\/api\/backup\/restore$/, 'backup.restore', 'backup', (req, body) => ({ restored: object(body).restored, include_accounts: req.query?.accounts === '1' })]
];

export function findAuditAction(method, path) {
  for (const [entryMethod, pattern, action, resource, details] of AUDIT_ACTIONS) {
    const match = entryMethod === method && pattern.exec(path);
    if (match) return { action, resource, details, match };
  }
  return null;
}
