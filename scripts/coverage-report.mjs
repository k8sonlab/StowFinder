#!/usr/bin/env node
// Turns the client and server lcov files into the markdown table CI posts on pull requests.
// Usage: node scripts/coverage-report.mjs --client client/coverage/lcov.info --server server/coverage/lcov.info [--changed changed.txt]
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MARKER = '<!-- coverage-report -->';

// Same limits as `npm run test:coverage` on each side
export const THRESHOLDS = {
  client: { lines: 85, functions: 85, branches: 80 },
  server: { lines: 85, functions: 85, branches: 65 }
};

const EMPTY = () => ({ lf: 0, lh: 0, fnf: 0, fnh: 0, brf: 0, brh: 0 });

// Reads an lcov file into per-file counts and totals
export function parseLcov(text) {
  const files = new Map();
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      current = EMPTY();
      files.set(line.slice(3), current);
    } else if (current && line.includes(':')) {
      const [key, value] = [line.slice(0, line.indexOf(':')), Number(line.slice(line.indexOf(':') + 1))];
      const field = { LF: 'lf', LH: 'lh', FNF: 'fnf', FNH: 'fnh', BRF: 'brf', BRH: 'brh' }[key];
      if (field) current[field] = value;
    } else if (line === 'end_of_record') {
      current = null;
    }
  }
  const total = EMPTY();
  for (const counts of files.values()) for (const key of Object.keys(total)) total[key] += counts[key];
  return { files, total };
}

const percent = (hit, found) => (found === 0 ? 100 : (hit / found) * 100);
const cell = (hit, found, minimum) => {
  const value = percent(hit, found);
  const mark = minimum === undefined ? '' : value >= minimum ? ' ✅' : ' ❌';
  return `${value.toFixed(1)}% (${hit}/${found})${mark}`;
};

function summaryRow(label, coverage, limits) {
  if (!coverage) return `| ${label} | not available | not available | not available |`;
  const { total } = coverage;
  return `| ${label} | ${cell(total.lh, total.lf, limits.lines)} | ${cell(total.fnh, total.fnf, limits.functions)} | ${cell(total.brh, total.brf, limits.branches)} |`;
}

// Files changed in the pull request that have coverage data, lowest first
function changedRows(changed, coverages) {
  const rows = [];
  for (const [side, coverage] of Object.entries(coverages)) {
    if (!coverage) continue;
    for (const [file, counts] of coverage.files) {
      const repoPath = `${side}/${file.replace(/^\.?\//, '')}`;
      if (changed.includes(repoPath) && counts.lf > 0) rows.push({ repoPath, counts });
    }
  }
  return rows.sort((a, b) => percent(a.counts.lh, a.counts.lf) - percent(b.counts.lh, b.counts.lf));
}

export function buildReport({ client, server, changed = [], thresholds = THRESHOLDS }) {
  const lines = [
    MARKER,
    '### Test coverage',
    '',
    '| | Lines | Functions | Branches |',
    '|---|---|---|---|',
    summaryRow('Client', client, thresholds.client),
    summaryRow('Server', server, thresholds.server),
    '',
    `Required: lines and functions at least ${thresholds.client.lines}%, branches at least ${thresholds.client.branches}% (client) / ${thresholds.server.branches}% (server).`
  ];
  const rows = changedRows(changed, { client, server });
  if (rows.length) {
    lines.push('', '<details open><summary>Files changed in this PR</summary>', '', '| File | Lines | Functions | Branches |', '|---|---|---|---|');
    for (const { repoPath, counts } of rows) {
      lines.push(`| \`${repoPath}\` | ${cell(counts.lh, counts.lf)} | ${cell(counts.fnh, counts.fnf)} | ${cell(counts.brh, counts.brf)} |`);
    }
    lines.push('', '</details>');
  }
  return lines.join('\n') + '\n';
}

const read = (path) => (path && existsSync(path) ? parseLcov(readFileSync(path, 'utf8')) : null);

function main(argv) {
  const args = Object.fromEntries(argv.slice(2).reduce((pairs, value, index, all) => (value.startsWith('--') ? [...pairs, [value.slice(2), all[index + 1]]] : pairs), []));
  const changed = args.changed && existsSync(args.changed)
    ? readFileSync(args.changed, 'utf8').split(/\r?\n/).filter(Boolean)
    : [];
  process.stdout.write(buildReport({ client: read(args.client), server: read(args.server), changed }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv);
