import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Pool } from 'pg';

const run = promisify(execFile);
const serverDirectory = fileURLToPath(new URL('..', import.meta.url));

// Runs the whole of builtin-categories.test.js against a throwaway PostgreSQL database.
// Set TEST_POSTGRES_URL to a server where the user may create databases, for example
// postgres://inventory_user:password@127.0.0.1:5432/postgres
test('built-in categories migrate on PostgreSQL', {
  skip: !process.env.TEST_POSTGRES_URL,
  timeout: 120000
}, async (t) => {
  const admin = new Pool({ connectionString: process.env.TEST_POSTGRES_URL });
  const databaseName = `inventory_test_${randomUUID().replaceAll('-', '')}`;
  let created = false;
  t.after(async () => {
    if (created) await admin.query(`DROP DATABASE "${databaseName}"`);
    await admin.end();
  });
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  created = true;

  const url = new URL(process.env.TEST_POSTGRES_URL);
  url.pathname = `/${databaseName}`;
  // The file runs directly (no nested runner), which avoids a flaky result stream between two runners
  // Inside a test run, NODE_TEST_CONTEXT makes a nested `node --test` report to its parent instead of printing
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const { stdout } = await run(process.execPath, ['--test-reporter=tap', 'tests/builtin-categories.test.js'], {
    cwd: serverDirectory,
    env: { ...env, TEST_DB_MODE: 'postgres', TEST_POSTGRES_DB_URL: url.toString() }
  });
  assert.match(stdout, /# fail 0/);
  assert.doesNotMatch(stdout, /# pass 0\b/);
});
