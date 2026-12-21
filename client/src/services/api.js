import axios from 'axios';

// Use environment variable if available, fallback to relative path for dev
const API_BASE = import.meta.env.VITE_API_BASE || '/api';

export const api = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json',
  }
});

export const entriesService = {
  getAll(filters = {}) {
    return api.get('/entries', { params: filters });
  },
  create(entry) {
    return api.post('/entries', entry);
  },
  update(id, entry) {
    return api.put(`/entries/${id}`, entry);
  },
  updateQuantity(id, quantity, expected_quantity) {
    return api.patch(`/entries/${id}/quantity`, { quantity, expected_quantity });
  },
  delete(id) {
    return api.delete(`/entries/${id}`);
  }
};

export const fieldsService = {
  addOption(fieldId, value) {
    return api.post(`/fields/${fieldId}/options`, { value });
  },
  update(fieldId, body) {
    return api.put(`/fields/${fieldId}`, body);
  },
  // force deletes the values items hold for this field too
  remove(fieldId, force = false) {
    return api.delete(`/fields/${fieldId}`, { params: force ? { force: true } : {} });
  },
  renameOption(optionId, value) {
    return api.put(`/fields/options/${optionId}`, { value });
  },
  removeOption(optionId, force = false) {
    return api.delete(`/fields/options/${optionId}`, { params: force ? { force: true } : {} });
  },
  // Deletes a field after moving its values: { target_field_id } into another field, or { to_notes: true }
  migrateDelete(fieldId, body) {
    return api.post(`/fields/${fieldId}/migrate-delete`, body);
  }
};

export const categoriesService = {
  getAll() {
    return api.get('/categories');
  },
  getFields(id) {
    return api.get(`/categories/${id}/fields`);
  },
  create(name, emoji) {
    return api.post('/categories', { name, emoji });
  },
  update(id, body) {
    return api.put(`/categories/${id}`, body);
  },
  createField(id, body) {
    return api.post(`/categories/${id}/fields`, body);
  },
  // force deletes the category's items too
  delete(id, force = false) {
    return api.delete(`/categories/${id}`, { params: force ? { force: true } : {} });
  },
  // body: { target_id, mapping: [{ from_field_id, to_field_id }], delete_source }
  movePreview(id, body) {
    return api.post(`/categories/${id}/move/preview`, body);
  },
  move(id, body) {
    return api.post(`/categories/${id}/move`, body);
  }
};

export const locationsService = {
  getShelves() {
    return api.get('/locations/shelves');
  },
  createShelf(shelf_code, location, notes = '') {
    return api.post('/locations/shelves', { shelf_code, location, notes });
  },
  getBoxes() {
    return api.get('/locations/boxes');
  },
  getBoxesByShelf(shelf_id) {
    return api.get(`/locations/boxes/shelf/${shelf_id}`);
  },
  createBox(shelf_id, storage_id = null, box_name = '', box_type = '') {
    return api.post('/locations/boxes', { shelf_id, storage_id, box_name, box_type });
  },
  updateShelf(id, { shelf_code, location, notes }) {
    return api.put(`/locations/shelves/${id}`, { shelf_code, location, notes });
  },
  moveShelfBoxes(id, shelf_id) {
    return api.put(`/locations/shelves/${id}/move-boxes`, { shelf_id });
  },
  deleteShelf(id) {
    return api.delete(`/locations/shelves/${id}`);
  },
  updateBox(id, { box_name, box_type }) {
    return api.put(`/locations/boxes/${id}`, { box_name, box_type });
  },
  moveBox(id, shelf_id) {
    return api.put(`/locations/boxes/${id}/move`, { shelf_id });
  },
  deleteBox(id) {
    return api.delete(`/locations/boxes/${id}`);
  }
};

export const backupService = {
  // withAccounts adds the accounts, their levels and the access settings (including password hashes) to the file
  download(withAccounts = false) {
    return api.get('/backup', { responseType: 'blob', params: withAccounts ? { accounts: 1 } : undefined });
  },
  restore(file, withAccounts = false) {
    // Sent as raw bytes: the server reads the file as-is and accepts large backups
    return api.post('/backup/restore', file, { params: withAccounts ? { accounts: 1 } : undefined, headers: { 'Content-Type': 'application/octet-stream' } });
  }
};

export const enumsService = {
  getTypes() {
    return api.get('/enums/types');
  },
  getValues(enum_type) {
    return api.get(`/enums/type/${enum_type}`);
  },
  createValue(enum_type, value) {
    return api.post(`/enums/type/${enum_type}/value`, { value });
  },
  deleteValue(enum_type, value) {
    return api.delete(`/enums/type/${enum_type}/value/${value}`);
  }
};

export const photosService = {
  getAll() {
    return api.get('/photos');
  },
  getLocator() {
    return api.get('/photos/locator');
  },
  getById(id) {
    return api.get(`/photos/${id}`);
  },
  // The image is sent as raw bytes, the caption as a query parameter
  upload(blob, caption = '') {
    return api.post('/photos', blob, { params: { caption }, headers: { 'Content-Type': blob.type || 'application/octet-stream' } });
  },
  replaceImage(id, blob) {
    return api.put(`/photos/${id}/image`, blob, { headers: { 'Content-Type': blob.type || 'application/octet-stream' } });
  },
  updateCaption(id, caption) {
    return api.put(`/photos/${id}`, { caption });
  },
  saveHotspots(id, hotspots) {
    return api.put(`/photos/${id}/hotspots`, { hotspots });
  },
  delete(id) {
    return api.delete(`/photos/${id}`);
  },
  imageUrl(id, version = 1) {
    return `${API_BASE}/photos/${id}/image?v=${version}`;
  }
};

// Signing in, accounts and access settings. The browser keeps the session cookie; the app never sees the token.
export const authService = {
  getSession() {
    return api.get('/auth/session');
  },
  login(username, password) {
    return api.post('/auth/login', { username, password });
  },
  setup(username, password) {
    return api.post('/auth/setup', { username, password });
  },
  logout() {
    return api.post('/auth/logout', {});
  },
  updateProfile(display_name) {
    return api.put('/auth/profile', { display_name });
  },
  changePassword(current_password, new_password) {
    return api.post('/auth/password', { current_password, new_password });
  },
  unlinkGoogle() {
    return api.delete('/auth/oidc/link');
  },
  // Sign in with Google is a full-page trip to the provider and back, so these are links, not requests
  oidcStartUrl(mode) {
    return `${API_BASE}/auth/oidc/start?mode=${mode === 'link' ? 'link' : 'login'}`;
  }
};

export const usersService = {
  getAll() {
    return api.get('/users');
  },
  create(user) {
    return api.post('/users', user);
  },
  update(id, changes) {
    return api.put(`/users/${id}`, changes);
  },
  delete(id) {
    return api.delete(`/users/${id}`);
  },
  unlinkGoogle(id) {
    return api.delete(`/users/${id}/identity`);
  }
};

export const settingsService = {
  get() {
    return api.get('/settings');
  },
  update(settings) {
    return api.put('/settings', settings);
  }
};

// Called when the server says a sign-in is needed (for example the session was ended on another device)
let unauthorizedHandler = null;
export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401 && error.response.data?.code === 'login_required') unauthorizedHandler?.();
    return Promise.reject(error);
  }
);
