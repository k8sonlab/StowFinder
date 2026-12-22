import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCsv, suggestMapping, previewRows } from '../utils/csvImport.js';

test('parseCsv reads quotes, line breaks in cells and common separators', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x ""y""","line1\nline2"\r\n\r\n'), [['a', 'b'], ['x "y"', 'line1\nline2']]);
  assert.deepEqual(parseCsv('a;b;c\n1;2;3'), [['a', 'b', 'c'], ['1', '2', '3']]);
  assert.deepEqual(parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a,b\r1,2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a,b\n1,'), [['a', 'b'], ['1', '']]);
  assert.throws(() => parseCsv('a\n"open'), /never closed/);
  assert.throws(() => parseCsv(42), /required/);
});

test('suggestMapping matches headers once and ignores the rest', () => {
  const fields = [{ key: 'model', label: 'Model' }, { key: 'size_mm', label: 'Size (mm)' }];
  const mapping = suggestMapping(['MODEL', 'model', 'size mm', 'Qty', 'Note', 'Container ID', 'other'], fields);
  assert.deepEqual(mapping.map((target) => target.to === 'field' ? target.key : target.to),
    ['model', 'ignore', 'size_mm', 'quantity', 'notes', 'container', 'ignore']);
});

test('previewRows reports an ambiguous container name and skips unknown fields', () => {
  const fields = [{ key: 'n', label: 'N', type: 'text', options: [] }];
  const containers = [{ id: 'c1', box_name: 'Same' }, { id: 'c2', box_name: 'Same' }, { id: 'c3', box_name: 'Solo' }];
  const mapping = [{ to: 'container' }, { to: 'field', key: 'gone' }, { to: 'field', key: 'n' }];
  const { rows } = previewRows({ fields, rows: [['same', 'x', 'a'], ['SOLO', 'x', 'b'], ['', 'x', '']], mapping, containers });
  assert.match(rows[0].errors[0], /several containers/);
  assert.equal(rows[1].container_id, 'c3');
  assert.equal(rows[2].container_id, null);
});
