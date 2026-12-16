import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-photos-'));
if (!process.env.DB_TYPE) process.env.DB_TYPE = 'sqlite';
process.env.DB_FILE = path.join(directory, 'inventory.db');

const { initializeDatabase, closeDatabase } = await import('../db.js');
const { runMigrations } = await import('../migrations/run.js');
const { Shelf, Box } = await import('../models/index.js');
const { Photo, Hotspot } = await import('../models/photos.js');
const { detectImageType } = await import('../routes/photos.js');
const { createBackup, parseBackup, restoreBackup } = await import('../utils/backup.js');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3, 250, 0, 255]);

before(async () => {
  await initializeDatabase();
  await runMigrations();
});

after(async () => {
  await closeDatabase();
  await rm(directory, { recursive: true });
});

test('detectImageType trusts the bytes, not the name, and rejects SVG', () => {
  assert.equal(detectImageType(JPEG), 'image/jpeg');
  assert.equal(detectImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'image/png');
  assert.equal(detectImageType(Buffer.from('RIFF....WEBPVP8 ')), 'image/webp');
  assert.equal(detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  assert.equal(detectImageType(Buffer.alloc(0)), null);
});

test('photo bytes round-trip exactly and squares resolve their targets', async () => {
  const shelf = await Shelf.create('PS', 'Wall');
  const box = await Box.create(shelf.id);
  const photo = await Photo.create({ caption: 'Kallax', mime_type: 'image/jpeg', data: JPEG });
  assert.equal(photo.size_bytes, JPEG.length);
  assert.ok((await Photo.getImage(photo.id)).data.equals(JPEG));

  const other = await Photo.create({ caption: 'Zoom', mime_type: 'image/jpeg', data: JPEG });
  const saved = await Hotspot.replaceForPhoto(photo.id, [
    { x: 0.1, y: 0.1, w: 0.2, h: 0.2, target_type: 'shelf', target_id: shelf.id },
    { x: 0.4, y: 0.1, w: 0.2, h: 0.2, target_type: 'box', target_id: box.id },
    { x: 0.7, y: 0.1, w: 0.2, h: 0.2, target_type: 'photo', target_id: other.id },
    { x: 0.1, y: 0.5, w: 0.2, h: 0.2, label: 'Top shelf' }
  ]);
  assert.deepEqual(saved.map((h) => h.target_name), ['PS', box.storage_id, 'Zoom', null]);
  assert.equal(saved[1].box_storage_id, box.storage_id);
  assert.ok(saved.every((h) => !h.broken));
  assert.equal((await Photo.getAll()).find((p) => p.id === photo.id).hotspot_count, 4);
  assert.equal((await Hotspot.findByTarget('shelf', shelf.id))[0].photo_id, photo.id);

  const located = await Hotspot.locator();
  assert.deepEqual(located.map((l) => l.code).sort(), ['PS', box.storage_id].sort());
  assert.equal(located.find((l) => l.code === 'PS').photo_id, photo.id);

  // a deleted box leaves a flagged square instead of vanishing
  await Box.delete(box.id);
  assert.equal((await Hotspot.getForPhoto(photo.id))[1].broken, true);

  // replacing is atomic: an invalid list leaves the old squares alone
  await assert.rejects(Hotspot.replaceForPhoto(photo.id, [{ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }]), /inside the photo/);
  assert.equal((await Hotspot.getForPhoto(photo.id)).length, 4);
  await assert.rejects(Hotspot.replaceForPhoto(photo.id, [{ x: 0, y: 0, w: 0.1, h: 0.1, target_type: 'photo', target_id: photo.id }]), /own photo/);
  await assert.rejects(Hotspot.replaceForPhoto(photo.id, [{ x: 0, y: 0, w: 0.1, h: 0.1, target_type: 'shelf', target_id: 'nope' }]), /does not exist|invalid/i);

  const replaced = await Photo.replaceImage(photo.id, { mime_type: 'image/png', data: Buffer.from([0x89, 0x50]) });
  assert.equal(replaced.version, 2);
  assert.equal((await Hotspot.getForPhoto(photo.id)).length, 4);

  assert.equal(await Photo.delete(photo.id), true);
  assert.equal((await Hotspot.getForPhoto(photo.id)).length, 0);
});

test('backup carries photos and squares, and version 1 backups still parse', async () => {
  const photo = await Photo.create({ caption: 'Backup me', mime_type: 'image/jpeg', data: JPEG });
  await Hotspot.replaceForPhoto(photo.id, [{ x: 0, y: 0, w: 0.5, h: 0.5, label: 'x' }]);
  const backup = JSON.parse(JSON.stringify(await createBackup()));
  assert.equal(backup.version, 2);
  const row = backup.tables.photos.find((p) => p.id === photo.id);
  assert.equal(typeof row.data.$base64, 'string');

  await Photo.delete(photo.id);
  await restoreBackup(parseBackup(Buffer.from(JSON.stringify(backup))));
  assert.ok((await Photo.getImage(photo.id)).data.equals(JPEG));
  assert.equal((await Hotspot.getForPhoto(photo.id)).length, 1);

  const v1 = { ...backup, version: 1, tables: { ...backup.tables } };
  delete v1.tables.photos; delete v1.tables.photo_hotspots;
  assert.deepEqual(parseBackup(Buffer.from(JSON.stringify(v1))).tables.photos, []);
});
