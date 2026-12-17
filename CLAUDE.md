# Instructions for AI assistants

Inventory app: Vue 3 + Vite client (`client/`), Express server (`server/`), SQLite (sql.js) or PostgreSQL, deployed with Helm. See CONTRIBUTING.md for the full contribution rules.

## Every change ships with tests

- **New feature or behaviour change:** add or update tests in the same change. Do not hand a feature back without them.
- **Bug fix:** add a test that fails without the fix.
- **Server** (`server/tests/*.test.js`, Node test runner): test new or changed routes over HTTP (see `tests/api-routes.test.js`) and new model logic. Data-layer code must work on **both** SQLite and PostgreSQL: run new data tests against both (`DB_TYPE=postgres DB_HOST=127.0.0.1 DB_PORT=55432 DB_SSL=disable` for a local Postgres).
- **Client** (`client/tests/*.test.js`, Vitest + @vue/test-utils): test new components, views, composables and utilities; mock `services/api.js` as the existing tests do.

## Coverage must not drop

CI fails below **85% lines, statements and functions** (server branches 65%, client branches 80%). Before finishing, run:

```bash
cd server && npm run test:coverage
cd client && npm run lint && npm run test:coverage
```

If a threshold fails, add meaningful tests for the code you wrote. Do not lower the thresholds, exclude files, or add assertion-free tests to get past them. If something genuinely cannot be tested, say so in the PR description.

## Pull requests

- Branch from `main`; use a `feature/` or `fix/` prefix.
- PRs are squash-merged and the **PR title decides the release**: `feat:` = minor, `fix:`/`perf:` = patch, `refactor|docs|test|build|ci|chore|revert:` = no release (see CONTRIBUTING.md).
- Never open a PR unless asked.

## Gotchas

- Several files use CRLF line endings (e.g. `server/db.js`, `server/index.js`, `README.md`, `ItemsView.vue`). Keep each file's existing line endings so diffs stay small.
- Theme colours come from the CSS variables in `client/src/styles/theme.css` (light and dark); do not hard-code colours in components.
- Photos live in the database (BYTEA/BLOB), not on disk, so multiple replicas work.
