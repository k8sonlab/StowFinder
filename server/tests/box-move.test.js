import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-move-'));
process.env.DB_TYPE = 'sqlite';
process.env.DB_FILE = path.join(directory, 'inventory.db');

const { initializeDatabase, closeDatabase } = await import('../db.js');
const { runMigrations } = await import('../migrations/run.js');
const { Shelf, Box } = await import('../models/index.js');
const { Entry } = await import('../models/customCategories.js');
const { query, exec } = await import('../db.js');

// An item of the Other Items category (its fields stay empty), in the given container
const otherEntry = async (containerId) => {
  const [category] = await query("SELECT id FROM categories WHERE name = 'Other Items'");
  return Entry.create({ category_id: category.id, container_id: containerId, quantity: 1, values: {} });
};

before(async () => {
  await initializeDatabase();
  await runMigrations();
});

after(async () => {
  await closeDatabase();
  await rm(directory, { recursive: true });
});

test('moving a box renumbers it on the target shelf and items follow', async () => {
  const a = await Shelf.create('MA', 'Garage');
  const b = await Shelf.create('MB', 'Shed');
  const box = await Box.create(a.id);
  await Box.create(b.id);
  const item = await otherEntry(box.id);

  const moved = await Box.move(box.id, b.id);
  assert.equal(moved.shelf_id, b.id);
  assert.equal(moved.storage_id, 'MB-B02');
  assert.equal(moved.box_name, 'MB-B02');
  assert.equal(moved.location, 'Shed');

  const after = await Entry.getById(item.id);
  assert.equal(after.storage_id, 'MB-B02');
  assert.equal(await Box.move('missing', b.id), null);
});

test('new boxes use the lowest free number on the shelf', async () => {
  const shelf = await Shelf.create('GAP', 'Attic');
  const b1 = await Box.create(shelf.id);
  const b2 = await Box.create(shelf.id);
  const b3 = await Box.create(shelf.id);
  assert.deepEqual([b1, b2, b3].map((b) => b.storage_id), ['GAP-B01', 'GAP-B02', 'GAP-B03']);

  // B01 and B03 exist -> B02 is reused
  await Box.delete(b2.id);
  assert.equal((await Box.create(shelf.id)).storage_id, 'GAP-B02');

  // B01..B03 exist -> B04
  assert.equal((await Box.create(shelf.id)).storage_id, 'GAP-B04');

  // A moved box also takes the lowest free number on its new shelf
  const other = await Shelf.create('GAP2', 'Cellar');
  const x = await Box.create(other.id);
  await Box.create(other.id);
  await Box.delete(x.id);
  const moved = await Box.move(b1.id, other.id);
  assert.equal(moved.storage_id, 'GAP2-B01');
  // ...and leaves its old number free for the next box on the first shelf
  assert.equal((await Box.create(shelf.id)).storage_id, 'GAP-B01');
});

test('boxes report how many items they hold', async () => {
  const shelf = await Shelf.create('CNT', 'Desk');
  const full = await Box.create(shelf.id);
  const empty = await Box.create(shelf.id);
  await otherEntry(full.id);
  await otherEntry(full.id);
  // Rows of the old tables are not counted: their items live on as entries
  await exec(`INSERT INTO items (id, name, item_type, box_id, quantity) VALUES ('33333333-3333-4333-8333-333333333333', 'Old', 'other', '${full.id}', 1)`);

  const boxes = await Box.getByShelfId(shelf.id);
  const counts = Object.fromEntries(boxes.map((b) => [b.storage_id, Number(b.item_count)]));
  assert.deepEqual(counts, { [full.storage_id]: 2, [empty.storage_id]: 0 });
  assert.equal(Number((await Box.getAll()).find((b) => b.id === full.id).item_count), 2);
});

test('renaming a shelf renumbers its boxes; empty shelves can be deleted', async () => {
  const shelf = await Shelf.create('RT21', 'Garage');
  const b1 = await Box.create(shelf.id);
  const b2 = await Box.create(shelf.id, null, 'Custom name');
  await Shelf.create('RS22', 'Shed');

  await assert.rejects(Shelf.rename(shelf.id, 'RS22'), /already exists/);
  await assert.rejects(Shelf.rename(shelf.id, '  '), /required/);
  assert.equal(await Shelf.rename('missing', 'X'), null);

  const { shelf: renamed, changes } = await Shelf.rename(shelf.id, 'RS21');
  assert.equal(renamed.shelf_code, 'RS21');
  assert.deepEqual(changes.map((c) => [c.old_storage_id, c.new_storage_id]), [['RT21-B01', 'RS21-B01'], ['RT21-B02', 'RS21-B02']]);
  const one = await Box.getWithShelf(b1.id);
  assert.equal(one.storage_id, 'RS21-B01');
  assert.equal(one.box_name, 'RS21-B01');
  assert.equal(one.shelf_code, 'RS21');
  const two = await Box.getWithShelf(b2.id);
  assert.equal(two.storage_id, 'RS21-B02');
  assert.equal(two.box_name, 'Custom name');

  await assert.rejects(Shelf.delete(shelf.id), /still has containers/);
  await Box.delete(b1.id);
  await Box.delete(b2.id);
  assert.deepEqual(await Shelf.delete(shelf.id), { id: shelf.id });
  assert.equal(await Shelf.getById(shelf.id), null);
  assert.equal(await Shelf.delete(shelf.id), null);
});

test('moving all boxes of a shelf keeps the shelf and reports old and new labels', async () => {
  const from = await Shelf.create('AT21', 'Garage');
  const to = await Shelf.create('AS22', 'Shed');
  const a = await Box.create(from.id);
  await Box.create(from.id);
  await Box.create(to.id);
  const item = await otherEntry(a.id);

  await assert.rejects(Shelf.moveBoxes(from.id, from.id), /different/);
  await assert.rejects(Shelf.moveBoxes(from.id, 'missing'), /not found/);
  assert.equal(await Shelf.moveBoxes('missing', to.id), null);

  const changes = await Shelf.moveBoxes(from.id, to.id);
  assert.deepEqual(changes.map((c) => [c.old_storage_id, c.new_storage_id, c.item_count]), [['AT21-B01', 'AS22-B02', 1], ['AT21-B02', 'AS22-B03', 0]]);
  assert.equal((await Entry.getById(item.id)).storage_id, 'AS22-B02');
  assert.equal((await Box.getByShelfId(from.id)).length, 0);
  assert.ok(await Shelf.getById(from.id));
  assert.deepEqual(await Shelf.moveBoxes(from.id, to.id), []);
});

test('deleting a box detaches the rows of the old tables too', async () => {
  const shelf = await Shelf.create('OLD', 'Shelf');
  const box = await Box.create(shelf.id);
  await exec(`INSERT INTO items (id, name, item_type, box_id, quantity) VALUES ('44444444-4444-4444-8444-444444444444', 'Old', 'other', '${box.id}', 1)`);
  const entry = await otherEntry(box.id);
  await Box.delete(box.id);
  assert.equal((await query("SELECT box_id FROM items WHERE id = '44444444-4444-4444-8444-444444444444'"))[0].box_id, null);
  assert.equal((await Entry.getById(entry.id)).container_id, null);
});
