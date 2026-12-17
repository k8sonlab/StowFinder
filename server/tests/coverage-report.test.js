import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MARKER, buildReport, parseLcov } from '../../scripts/coverage-report.mjs';

const lcov = (files) => files.map(([name, lf, lh, fnf, fnh, brf, brh]) =>
  `TN:\nSF:${name}\nFNF:${fnf}\nFNH:${fnh}\nLF:${lf}\nLH:${lh}\nBRF:${brf}\nBRH:${brh}\nend_of_record`).join('\n');

test('parseLcov adds up each file into totals', () => {
  const { files, total } = parseLcov(lcov([['a.js', 10, 9, 2, 2, 4, 3], ['b.js', 10, 5, 3, 1, 0, 0]]));
  assert.equal(files.size, 2);
  assert.deepEqual(total, { lf: 20, lh: 14, fnf: 5, fnh: 3, brf: 4, brh: 3 });
});

test('the report is a client/server table with pass and fail marks', () => {
  const client = parseLcov(lcov([['src/a.js', 100, 95, 10, 10, 10, 9]]));
  const server = parseLcov(lcov([['models/x.js', 100, 80, 10, 8, 10, 5]]));
  const report = buildReport({ client, server });
  assert.ok(report.startsWith(MARKER));
  assert.match(report, /\| Client \| 95\.0% \(95\/100\) ✅ \| 100\.0% \(10\/10\) ✅ \| 90\.0% \(9\/10\) ✅ \|/);
  assert.match(report, /\| Server \| 80\.0% \(80\/100\) ❌ \| 80\.0% \(8\/10\) ❌ \| 50\.0% \(5\/10\) ❌ \|/);
});

test('missing coverage is reported as not available instead of failing', () => {
  const report = buildReport({ client: null, server: null });
  assert.match(report, /\| Client \| not available/);
  assert.match(report, /\| Server \| not available/);
});

test('files changed in the PR are listed, least covered first, and others are left out', () => {
  const client = parseLcov(lcov([['src/good.js', 10, 10, 1, 1, 0, 0], ['src/bad.js', 10, 2, 1, 0, 2, 0], ['src/untouched.js', 10, 1, 1, 0, 0, 0]]));
  const report = buildReport({ client, server: null, changed: ['client/src/good.js', 'client/src/bad.js', 'README.md'] });
  assert.ok(report.indexOf('client/src/bad.js') < report.indexOf('client/src/good.js'));
  assert.ok(!report.includes('untouched'));
  assert.match(report, /Files changed in this PR/);
  assert.ok(!buildReport({ client, server: null, changed: [] }).includes('Files changed'));
});
