import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/api.js', () => ({ photosService: { getLocator: vi.fn() } }));

let photosService;
let lib;
beforeEach(async () => {
  vi.resetModules();
  ({ photosService } = await import('../src/services/api.js'));
  lib = await import('../src/composables/useLocationPhotos.js');
});

describe('location photo links', () => {
  it('links a box to its own square, else to its shelf square', async () => {
    photosService.getLocator.mockResolvedValue({ data: [
      { code: 'S01', photo_id: 'p1', hotspot_id: 'h1' },
      { code: 'S02-B03', photo_id: 'p1', hotspot_id: 'h2' }
    ] });
    await lib.loadLocationPhotos();
    expect(lib.photoLinkFor('S02-B03')).toEqual({ name: 'photo', params: { id: 'p1' }, query: { spot: 'h2' } });
    expect(lib.photoLinkFor('S01-B07').query.spot).toBe('h1');
    expect(lib.photoLinkFor('S09-B01')).toBeNull();
    expect(lib.photoLinkFor('')).toBeNull();
    expect(lib.photoLinkFor(null)).toBeNull();
  });

  it('loads once, can be reloaded, and shows no links when loading fails', async () => {
    photosService.getLocator.mockResolvedValue({ data: [] });
    await lib.loadLocationPhotos();
    await lib.loadLocationPhotos();
    expect(photosService.getLocator).toHaveBeenCalledTimes(1);
    photosService.getLocator.mockRejectedValue(new Error('down'));
    await lib.loadLocationPhotos({ force: true });
    expect(photosService.getLocator).toHaveBeenCalledTimes(2);
    expect(lib.photoLinkFor('S01')).toBeNull();
  });

  it('copes with an empty response', async () => {
    photosService.getLocator.mockResolvedValue({ data: null });
    await lib.loadLocationPhotos();
    expect(lib.photoLinkFor('S01')).toBeNull();
  });
});
