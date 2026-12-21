import { beforeEach, describe, expect, it } from 'vitest';
import { api, authService, backupService, categoriesService, entriesService, enumsService, fieldsService, locationsService, photosService, settingsService, setUnauthorizedHandler, usersService } from '../src/services/api.js';

let calls;
beforeEach(() => {
  calls = [];
  // Every request is answered locally, so the tests see exactly what the app would send
  api.defaults.adapter = async (config) => {
    calls.push(config);
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
  };
});

const last = () => calls.at(-1);
const body = (config) => (typeof config.data === 'string' ? JSON.parse(config.data) : config.data);

describe('API service', () => {
  it('entries and field options', async () => {
    await entriesService.getAll({ search: 'x', category_id: 'c1' });
    expect(last()).toMatchObject({ method: 'get', url: '/entries', params: { search: 'x', category_id: 'c1' } });
    await entriesService.create({ category_id: 'c1', values: {} });
    expect(last()).toMatchObject({ method: 'post', url: '/entries' });
    await entriesService.update('1', { quantity: 2 });
    expect(last()).toMatchObject({ method: 'put', url: '/entries/1' });
    await entriesService.updateQuantity('1', 5, 4);
    expect(last()).toMatchObject({ method: 'patch', url: '/entries/1/quantity' });
    expect(body(last())).toEqual({ quantity: 5, expected_quantity: 4 });
    await entriesService.delete('1');
    expect(last()).toMatchObject({ method: 'delete', url: '/entries/1' });
    await fieldsService.addOption('f1', 'Brass');
    expect(last()).toMatchObject({ method: 'post', url: '/fields/f1/options' });
    expect(body(last())).toEqual({ value: 'Brass' });
  });

  it('categories and field options', async () => {
    await categoriesService.getAll();
    expect(last().url).toBe('/categories');
    await categoriesService.create('Cables', '🔌');
    expect(body(last())).toEqual({ name: 'Cables', emoji: '🔌' });
    await categoriesService.getFields('c1');
    expect(last().url).toBe('/categories/c1/fields');
    await categoriesService.delete('c1');
    expect(last()).toMatchObject({ method: 'delete', url: '/categories/c1' });
    await enumsService.getTypes();
    expect(last().url).toBe('/enums/types');
    await enumsService.getValues('screw_material');
    expect(last().url).toBe('/enums/type/screw_material');
    await enumsService.createValue('screw_material', 'Brass');
    expect(last()).toMatchObject({ method: 'post', url: '/enums/type/screw_material/value' });
    await enumsService.deleteValue('screw_material', 'Brass');
    expect(last()).toMatchObject({ method: 'delete', url: '/enums/type/screw_material/value/Brass' });
  });

  it('locations', async () => {
    await locationsService.getShelves();
    expect(last().url).toBe('/locations/shelves');
    await locationsService.createShelf('S01', 'Garage');
    expect(body(last())).toEqual({ shelf_code: 'S01', location: 'Garage', notes: '' });
    await locationsService.getBoxes();
    expect(last().url).toBe('/locations/boxes');
    await locationsService.getBoxesByShelf('s1');
    expect(last().url).toBe('/locations/boxes/shelf/s1');
    await locationsService.createBox('s1');
    expect(body(last())).toEqual({ shelf_id: 's1', storage_id: null, box_name: '', box_type: '' });
    await locationsService.updateBox('b1', { box_name: 'n', box_type: 't' });
    expect(last()).toMatchObject({ method: 'put', url: '/locations/boxes/b1' });
    await locationsService.moveBox('b1', 's2');
    expect(last().url).toBe('/locations/boxes/b1/move');
    await locationsService.deleteBox('b1');
    expect(last()).toMatchObject({ method: 'delete', url: '/locations/boxes/b1' });
  });

  it('backup', async () => {
    await backupService.download();
    expect(last()).toMatchObject({ url: '/backup', responseType: 'blob' });
    const file = new Blob(['{}']);
    await backupService.restore(file);
    expect(last()).toMatchObject({ method: 'post', url: '/backup/restore' });
    expect(last().headers['Content-Type']).toBe('application/octet-stream');
    expect(last().params).toBeUndefined();

    await backupService.download(true);
    expect(last()).toMatchObject({ url: '/backup', params: { accounts: 1 } });
    await backupService.restore(file, true);
    expect(last()).toMatchObject({ url: '/backup/restore', params: { accounts: 1 } });
  });

  it('photos', async () => {
    await photosService.getAll();
    expect(last().url).toBe('/photos');
    await photosService.getLocator();
    expect(last().url).toBe('/photos/locator');
    await photosService.getById('p1');
    expect(last().url).toBe('/photos/p1');
    const blob = new Blob(['x'], { type: 'image/jpeg' });
    await photosService.upload(blob, 'Wall');
    expect(last()).toMatchObject({ method: 'post', url: '/photos', params: { caption: 'Wall' } });
    expect(last().headers['Content-Type']).toBe('image/jpeg');
    await photosService.upload(new Blob(['x']));
    expect(last().headers['Content-Type']).toBe('application/octet-stream');
    await photosService.replaceImage('p1', blob);
    expect(last()).toMatchObject({ method: 'put', url: '/photos/p1/image' });
    await photosService.replaceImage('p1', new Blob(['x']));
    expect(last().headers['Content-Type']).toBe('application/octet-stream');
    await photosService.updateCaption('p1', 'New');
    expect(body(last())).toEqual({ caption: 'New' });
    await photosService.saveHotspots('p1', [{ x: 0 }]);
    expect(last()).toMatchObject({ method: 'put', url: '/photos/p1/hotspots' });
    expect(body(last())).toEqual({ hotspots: [{ x: 0 }] });
    await photosService.delete('p1');
    expect(last()).toMatchObject({ method: 'delete', url: '/photos/p1' });
    expect(photosService.imageUrl('p1', 3)).toBe('/api/photos/p1/image?v=3');
    expect(photosService.imageUrl('p1')).toBe('/api/photos/p1/image?v=1');
  });

  it('sign-in, accounts and settings', async () => {
    await authService.getSession();
    expect(last()).toMatchObject({ method: 'get', url: '/auth/session' });
    await authService.login('boss', 'secret password');
    expect(last()).toMatchObject({ method: 'post', url: '/auth/login' });
    expect(body(last())).toEqual({ username: 'boss', password: 'secret password' });
    await authService.logout();
    expect(last()).toMatchObject({ method: 'post', url: '/auth/logout' });
    await authService.changePassword('old', 'new');
    expect(body(last())).toEqual({ current_password: 'old', new_password: 'new' });
    await authService.unlinkGoogle();
    expect(last()).toMatchObject({ method: 'delete', url: '/auth/oidc/link' });
    expect(authService.oidcStartUrl('link')).toBe('/api/auth/oidc/start?mode=link');
    expect(authService.oidcStartUrl('login')).toBe('/api/auth/oidc/start?mode=login');
    expect(authService.oidcStartUrl('anything else')).toBe('/api/auth/oidc/start?mode=login');

    await usersService.getAll();
    expect(last()).toMatchObject({ method: 'get', url: '/users' });
    await usersService.create({ username: 'a', password: 'p', role: 'read' });
    expect(last()).toMatchObject({ method: 'post', url: '/users' });
    await usersService.update('u1', { role: 'write' });
    expect(last()).toMatchObject({ method: 'put', url: '/users/u1' });
    await usersService.delete('u1');
    expect(last()).toMatchObject({ method: 'delete', url: '/users/u1' });
    await usersService.unlinkGoogle('u1');
    expect(last()).toMatchObject({ method: 'delete', url: '/users/u1/identity' });

    await settingsService.get();
    expect(last()).toMatchObject({ method: 'get', url: '/settings' });
    await settingsService.update({ login_enabled: true });
    expect(last()).toMatchObject({ method: 'put', url: '/settings' });
    expect(body(last())).toEqual({ login_enabled: true });
  });

  it('tells the app when the server asks for a sign-in, and only then', async () => {
    let signedOut = 0;
    setUnauthorizedHandler(() => { signedOut += 1; });
    const fail = (status, data) => {
      api.defaults.adapter = async (config) => Promise.reject(Object.assign(new Error('failed'), { config, response: { status, data } }));
    };
    fail(401, { code: 'login_required' });
    await expect(entriesService.getAll()).rejects.toThrow('failed');
    expect(signedOut).toBe(1);
    fail(401, { error: 'Wrong username or password.' });
    await expect(authService.login('a', 'b')).rejects.toThrow();
    fail(403, { code: 'forbidden' });
    await expect(entriesService.delete('1')).rejects.toThrow();
    expect(signedOut).toBe(1);
    setUnauthorizedHandler(null);
    fail(401, { code: 'login_required' });
    await expect(entriesService.getAll()).rejects.toThrow('failed');
  });
});
