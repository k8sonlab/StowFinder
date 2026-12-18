import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readWorkbook, rowsToObjects } from '../utils/readWorkbook.js';
import { writeWorkbook } from './helpers/xlsx.js';

test('rowsToObjects keys rows by header and skips empty cells and blank rows', () => {
  assert.deepEqual(rowsToObjects(undefined), []);
  assert.deepEqual(rowsToObjects([]), []);
  assert.deepEqual(rowsToObjects([['A', ' B ', null]]), []);
  assert.deepEqual(
    rowsToObjects([['A', ' B ', null], [1, null, 'x'], [null, null, null], ['', 'two', 'ignored']]),
    [{ A: 1 }, { B: 'two' }]
  );
});

test('readWorkbook returns every sheet name with its rows as objects', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-workbook-'));
  t.after(() => rm(directory, { recursive: true }));
  const file = path.join(directory, 'book.xlsx');
  await writeWorkbook(file, {
    Shelves: [{ 'Shelf ID': 'S1', Location: 'Garage' }, { 'Shelf ID': 'S2' }],
    Screws: [{ Size: 'M3', Amount: 1.5 }],
    Empty: []
  });

  const workbook = await readWorkbook(file);
  assert.deepEqual(workbook.SheetNames, ['Shelves', 'Screws', 'Empty']);
  assert.deepEqual(workbook.Sheets.Shelves, [{ 'Shelf ID': 'S1', Location: 'Garage' }, { 'Shelf ID': 'S2' }]);
  assert.deepEqual(workbook.Sheets.Screws, [{ Size: 'M3', Amount: 1.5 }]);
  assert.deepEqual(workbook.Sheets.Empty, []);
});
