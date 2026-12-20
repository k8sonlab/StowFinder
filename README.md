<p align="center"><img src="docs/assets/stowfinder-logo.svg" alt="StowFinder" height="64"></p>

# StowFinder

[![CI](https://github.com/k8sonlab/stowfinder/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/k8sonlab/stowfinder/actions/workflows/ci.yml)
[![Release](https://github.com/k8sonlab/stowfinder/actions/workflows/release.yml/badge.svg)](https://github.com/k8sonlab/stowfinder/actions/workflows/release.yml)
[![License](https://img.shields.io/github/license/k8sonlab/stowfinder)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/k8sonlab/stowfinder)](https://github.com/k8sonlab/stowfinder/releases)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/stowfinder)](https://artifacthub.io/packages/search?repo=stowfinder)

> **Note:** This project is vibe coded: it was built largely with AI coding assistants (Claude Code) under human direction. It is covered by automated tests and CI, but review it before relying on it for anything important.
 
A full-stack inventory management application with Node.js backend, PostgreSQL database, and Vue.js frontend. Built to manage your hobby parts collection with multiple item types (screws, nuts, bearings, RC parts, etc.) organized across shelves and boxes.

**🎯 Dual Database Support:** Use **SQLite** (local, zero setup) or **PostgreSQL** (production/K8s). Choose via `DB_TYPE` environment variable!

## Documentation

| Document | For |
| --- | --- |
| [Installation guide](docs/INSTALL.md) | local, Docker Compose and Helm, configuration reference |
| [User guide](docs/USER-GUIDE.md) | using the app every day: adding items, shelves and boxes, photos, accounts, backups |
| [DEPLOYMENT.md](DEPLOYMENT.md) | running it on Kubernetes with Helm, Envoy Gateway, PostgreSQL |
| [API reference](docs/API.md) | every endpoint and the access level it needs |
| [CONTRIBUTING.md](CONTRIBUTING.md) | tests, pull requests and how releases are versioned |

## Project Structure

```
inventory/
├── server/              # Node.js + Express API
│   ├── routes/         # API routes
│   ├── models/         # Database models
│   ├── migrations/     # Database migrations
│   ├── utils/          # Utility functions
│   ├── package.json
│   └── index.js        # Main server file
├── client/             # Vue.js frontend
│   ├── src/
│   │   ├── components/ # Vue components
│   │   ├── views/      # Page views
│   │   ├── services/   # API service
│   │   ├── App.vue
│   │   └── main.js
│   ├── package.json
│   └── vite.config.js
├── docker/             # Docker & Kubernetes configs
│   ├── Dockerfile.server
│   ├── Dockerfile.client
│   ├── docker-compose.yml
│   └── kubernetes.yaml
├── scripts/            # Utility scripts
│   ├── setup.js       # One-command setup
│   └── analyze-excel.js
└── Generic Items Storage.xlsx  # Your inventory data
```

## Features

- ✅ **Dual Database Support**: Choose between SQLite (local) or PostgreSQL (production) via env variable
- ✅ **Multiple Item Types**: Screws, Nuts, Bearings, RC Parts, Oils/Pastes, Batteries, and more
- ✅ **Hierarchical Storage**: Shelves → Boxes → Items
- ✅ **Excel Import**: Automatically imports all data from your Excel file
- ✅ **Search & Filter**: Find items by name, location, or category
- ✅ **Dynamic Parameters**: Different item types have different parameters (stored as JSON)
- ✅ **Quantity Tracking**: Keep track of stock levels
- ✅ **Catalog Reference**: Centralized catalog of options (sizes, colors, companies, etc.)
- ✅ **Responsive Vue.js UI**: Modern, mobile-friendly interface with light and dark themes
- ✅ **Add values as you go**: every dropdown has a `-- New entry --` choice, so you never leave a half-filled form
- ✅ **Location photos**: mark shelves on a photo of your storage; photos live in the database
- ✅ **Accounts and login**: Read / Write / Admin levels, optional login, Google sign-in by linking
- ✅ **Installable on Android** (PWA) and **JSON access and audit logs**
- ✅ **Backup and restore** of everything, optionally including accounts
- ✅ **REST API**: Fully documented REST endpoints
- ✅ **Docker & Kubernetes Ready**: Deploy anywhere

## Quick Start

### Prerequisites
- **Node.js 24** (the Docker images and CI use Node 24; Node 22+ also works)
- **npm 10+**
- **PostgreSQL 15+** (optional - use SQLite if you don't have it)

### ⚡ Fastest Setup (SQLite)

```bash
# Install dependencies
cd server && npm install
cd ../client && npm install
cd ..

# Create database and import Excel data
npm run migrate
npm run import-excel

# Start servers
cd server && npm run dev    # Terminal 1
# (new terminal)
cd client && npm run dev    # Terminal 2
```

Access the app at **http://localhost:5173** ✨

The header version is embedded at frontend build time using `VITE_APP_VERSION`. Release CI passes the image metadata version, so a release tagged `v0.1.4` displays `v0.1.4`. Unversioned local builds show `dev`. For a manual build, use `VITE_APP_VERSION=0.1.4 npm run build` in `client/`, or pass `--build-arg VITE_APP_VERSION=0.1.4` when building a frontend Docker image. Changing this value requires rebuilding the frontend; runtime environment variables do not change an already compiled badge.

### 🐘 Using PostgreSQL (K8s)

1. Update `.env` in `server/`:
   ```env
   DB_TYPE=postgres
   DB_HOST=your-k8s-postgres-host
   DB_USER=your_user
   DB_PASSWORD=your_password
   DB_NAME=your_db
   ```

2. Run setup:
   ```bash
   npm run migrate
   npm run import-excel
   ```

### Docker Setup

```bash
cd docker
docker-compose up
```

Access the app at http://localhost:5173

### Kubernetes Deployment

1. **Build images**
   ```bash
   docker build -f docker/Dockerfile.server -t stowfinder-server:latest .
   docker build -f docker/Dockerfile.client -t stowfinder-client:latest .
   ```

2. **Load images into Kubernetes** (if using local cluster)
   ```bash
   kind load docker-image stowfinder-server:latest
   kind load docker-image stowfinder-client:latest
   ```

3. **Deploy**
   ```bash
   kubectl apply -f docker/kubernetes.yaml
   ```

4. **Access the app**
   ```bash
   kubectl port-forward -n inventory-app svc/inventory-client 5173:5173
   ```
   Then open http://localhost:5173

## Install as an app (Android)

The web app is a PWA. Open it in Chrome on Android over **HTTPS**, then use the settings cog → **Install app** (or Chrome's menu → *Install app*). It gets its own home-screen icon and opens full-screen.

- Only the app itself (scripts, styles, icons) is cached. Your data is never cached, so stock numbers are always live; without a connection the app shows an "offline" notice.
- Chrome only offers installation on HTTPS (or `localhost`).
- Updates install themselves the next time the app is opened with a connection.

## Logging and audit trail

Everything is written to stdout as **one JSON object per line**, so any log collector (Loki, Elasticsearch, CloudWatch...) can parse it. Filter on `type`:

| `type` | From | What |
| --- | --- | --- |
| `access` | nginx (web container) and the API | Every request: method, path (no query string), status, timing, client address, `user_agent`, `forwarded_for`, `request_id` |
| `audit` | the API | Every change to your data, plus downloading the full backup |

nginx creates a `request_id` (or keeps a sane one sent by the gateway), forwards it as `X-Request-Id`, and the API puts it in its access line, its audit line and the `X-Request-Id` response header. Searching one id shows the whole journey of a request.

```json
{"type":"audit","timestamp":"2026-12-18T05:06:16.400Z","request_id":"trace-abc-12345","action":"item.quantity_change","outcome":"success","status":200,"resource":"item","resource_id":"...","actor":{"type":"anonymous","ip":"10.0.0.7","forwarded_for":"203.0.113.9","user_agent":"Mozilla/5.0 ..."},"details":{"source_type":"screw","from":5,"to":9},"duration_ms":4.2}
```

**What is audited:** item create / update / quantity change (old and new value) / delete; categories; shelves (create, rename, move boxes, delete); boxes (create, update, move, delete); field options; photos (upload, replace picture, save squares, rename, delete); `backup.download` and `backup.restore` (with the restored counts). Any other write under `/api/` is logged as `api.write`. `outcome` is `success`, `failure` (rejected, conflicting or invalid requests, with a `reason`) or `aborted` (client disconnected).

**What is not logged:** reads, health checks, notes, photo bytes and backup contents (only ids, names, field names and counts), so the audit trail itself never leaks the inventory.

Without a signed-in user, `actor` is the network address, forwarded address and user agent. For a signed-in user it is their id, username and level. Pods are ephemeral: keep these lines with your cluster log collector if you need a lasting trail.

## Login, accounts and settings

Open **Settings** (cog menu) as an administrator. Out of the box nothing changes: there is no login and everyone can do everything.

- **Require login:** turns the sign-in page on. It can only be turned on once at least one active administrator account exists, and with login on the last active administrator cannot be deleted, disabled or demoted.
- **Without login** you choose the access level of visitors: **Read**, **Write**, or **Admin** (full control, the default, which is how the app worked before login existed). An administrator can still sign in from the menu to manage a site that is read-only or write-only for visitors.
- **Accounts** have one of three levels: **Read** (look only), **Write** (also add, change and delete inventory) and **Admin** (also accounts, settings, and backup download/restore).
- **Staying signed in:** a successful sign-in sets a random token in an `httpOnly`, `SameSite=Lax` cookie (`Secure` when the gateway says the request was HTTPS). Only a hash of the token is stored, in the database, so all backend replicas share sessions. A session lasts 90 days from the last use, so the installed Android app stays signed in. Resetting a password, disabling an account or changing your own password signs the other devices out.
- Passwords are at least 10 characters and stored as salted scrypt hashes. Eight wrong passwords for a username pause that username for 15 minutes (counted per replica).
- **Backups and accounts:** a normal backup holds only inventory data, so restoring it never changes who can sign in. On the Backup page an administrator can tick **Include accounts, access levels and settings**; the file then also holds every account with its level, the linked Google accounts and the access settings. Passwords are in it only as salted scrypt hashes (never the passwords themselves, and never sessions), but treat the file as secret. To bring accounts back, tick **Also restore accounts** when restoring: it replaces all accounts, refuses a file without an active administrator, and signs everybody out afterwards.
- Every sign-in, sign-out, account change and settings change is written to the [audit log](#logging-and-audit-trail), and changes made by a signed-in person record their username.

### Sign in with Google

Optional. People keep their username and password account, and **link** a Google account to it under **Settings → My account → Link Google account**. After that the login page offers *Sign in with Google*. A Google account that nobody linked is refused, and nothing is created automatically, so only people you gave an account can get in. Administrators see who has a link and can remove it (Settings → Accounts → *Unlink Google*), and people can unlink themselves.

Set it up once:

1. In the Google Cloud console create an **OAuth client ID** of type *Web application*. Add this **authorized redirect URI**: `https://<your address>/api/auth/oidc/callback`.
2. Give the backend these environment variables (the secret belongs in a Kubernetes Secret, never in the settings page or the database):

| Variable | Meaning |
| --- | --- |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | from the OAuth client; Google sign-in is off until both are set |
| `PUBLIC_URL` | the address people open, e.g. `https://inventory.example.com`; used to build the redirect URI |
| `OIDC_ISSUER` | optional, defaults to `https://accounts.google.com`; any OpenID Connect provider (Keycloak, Authentik...) works the same way |

With Helm add them under `backend.env` (see the example in `values.yaml`). The sign-in uses the authorization code flow with PKCE, `state` and `nonce`; accounts are matched by Google's stable user id, not by email address. Successful and failed Google sign-ins and links are in the audit log.

If you ever lock yourself out, run `UPDATE app_settings SET value = 'false' WHERE key = 'login_enabled'` on the database to switch login off again.

## Data Structure

### Clean re-import

By default, imports can append duplicate items (for example, screws). To replace all application data with the workbook:

```bash
cd server
npm run import-excel -- ../g.xlsx --clean

# Keep existing shelves and boxes, but clear everything else before importing:
npm run import-excel -- ../g.xlsx --empty
```

`--clean` deletes **all inventory items, shelves, boxes, categories, and dropdown values** from the configured database before importing. It preserves the tables and schema. Back up the database first and stop other application writers during the import. The clear operation is atomic, but the subsequent import is not: an import failure can leave partially imported data. Fix the error and retry with `--clean`.

`--empty` preserves existing shelves and boxes (including their IDs), but clears all inventory items, categories, and dropdown values before importing. Shelves and boxes from the workbook are then reused or created as usual. Both reset modes remove data not present in the workbook, except the locations preserved by `--empty`. The flags cannot be combined.

The workbook is read and required sheets are checked before clearing. Missing files, unreadable workbooks, or missing required sheets do not clear data. Use `npm run import-excel -- --help` for usage. Omitting both flags preserves the existing import behavior.

Your Excel file has the following structure:

| Sheet | Purpose | Key Fields |
|-------|---------|-----------|
| **Shelves** | Storage locations (e.g., Brown Kallax, White Shelf) | Shelf ID, Location, Notes |
| **Boxes** | Physical containers within shelves | Shelf ID, Storage ID (S11-B01), Box Name, Box Type |
| **Screws** | Fastener inventory | Size, Length, Head Type, Drive Type, Thread Type, Storage ID, Amount |
| **Nut** | Fasteners | Size, Type, Color, Washer, Storage ID, Amount |
| **Bearings** | Rolling elements | Type, Model Type, ID, OD, Width, Storage ID, Amount |
| **Other Items** | Miscellaneous parts | Item Type, Name, Storage ID, Amount |
| **Cables** | Cables and adapters (created by the migration; no Excel sheet) | Type, End A, End B, Length, Gauge, Color, Name, Company, Storage ID, Amount |
| **RC Parts** | RC model parts | Company, Model, Item Type, Part Number, Storage ID, Amount |
| **OilsPAstes** | Lubricants | Company, Type, Weight/Type, ML, Storage ID, Amount |
| **Batteries** | Power sources | Type, Amount, Model, Expiration |
| **Types Catalog** | Reference data for enums | Head Types, Thread Types, Drive Types, Colors, etc. |

All inventory items are linked to boxes via the **Storage ID** field, which is the unique identifier for each box.

## API Endpoints

### Health checks
- `GET /healthz` - Always returns HTTP 200 while the server is running (Kubernetes liveness).
- `GET /healthz/ready` - Returns HTTP 200 if PostgreSQL responds to `SELECT 1`, or if SQLite is configured. Returns HTTP 503 if PostgreSQL is unavailable.
- `GET /api/health` - Existing API health endpoint, unchanged.

PostgreSQL pool connections time out after 2 seconds, and readiness queries time out after 2 seconds. Kubernetes readiness probes allow 5 seconds for the check. The server still initializes the database and runs migrations before accepting HTTP requests.

Run backend health endpoint tests with `cd server && npm test`.

Frontend checks run in CI and locally with `cd client && npm run lint && npm test`. Tests use Vitest with jsdom and mocked API calls; they cover the inline quantity editor (validation, conflicts, failures, double-submit), the debounced, stale-response-safe search, the per-category table columns, editing Other Items, the Manage page option cards, and routing.

Frontend structure: components use `<script setup>`; navigation uses `vue-router` with hash URLs (`#/items`, `#/items/<category>`, `#/locations`, `#/manage`) defined in `client/src/router.js`; the Manage page's per-family option cards are one reusable `FieldOptionsCard` driven by the list in `ManageView.vue`. Errors and delete confirmations are shown in the page (toasts and a confirmation dialog from `NotificationHost`, driven by `client/src/composables/useNotifications.js`) instead of browser `alert()`/`confirm()`.

The Items page is split into small parts. `views/ItemsView.vue` only wires them together; `components/ItemsTable.vue` renders the table, sorting and pagination from the column lists in `config/tableColumns.js`; `components/ItemFormModal.vue` is the add/edit dialog, rendered from the per-category definitions in `config/itemForms.js` (fields, defaults, how to read an item and how to build the API payload); `composables/useItemsSearch.js` holds loading, search debounce and stale-response handling. To add or change a kind of item, edit the two files in `config/`.

To also run the PostgreSQL Excel-import integration test and run the quantity API tests against PostgreSQL, set `TEST_POSTGRES_URL` to a PostgreSQL connection URL when running `npm test`. Tests create and remove their own isolated databases; the test user needs `CREATE DATABASE` permission. They cover floating-to-integer quantity migration, rounding down imported quantities, decimal dimensions, and quantity-only updates for every item source. Without this variable, the import integration test is skipped and quantity API tests use SQLite.

### Items
- `GET /api/items` - List all items (supports filters: search, category_id, box_id, item_type)
- `GET /api/items/:id` - Get single item
- `POST /api/items` - Create item
- `PUT /api/items/:id` - Update item
- `DELETE /api/items/:id` - Delete item
- `PATCH /api/items/:id/quantity` - Update only quantity and its modification timestamp. Send `{ "source_type": "screw", "quantity": 1, "expected_quantity": 3 }`. Supports all item sources. Integer quantities between 0 and 2147483647 are required; fractions and unrelated fields are rejected. Stale edits return HTTP 409 with the current quantity.

Click a quantity in any category tab to edit it inline, then **Save** (or press Enter). **Cancel** or Escape discards the edit. Quantities are non-negative whole numbers, including zero. Errors leave the editor open without reporting success; conflicting edits show the current quantity for review before retrying. No other item fields are updated.

Search works across categories, including JSON item parameters and washer/bearing dimensions, with case-insensitive matching. PostgreSQL dimensions are returned as JSON numbers like SQLite dimensions, without fixed-scale trailing zeros. The item list shows loading and error states and ignores outdated responses when switching tabs or changing search quickly.

Search runs 350 ms after typing stops, rather than on every keystroke. Press Enter to search immediately. Existing results stay visible while a search loads; selecting another category cancels pending search timers and loads that category immediately.

#### Try quantity editing locally with SQLite

Use a separate database to avoid changing your usual inventory. From `server/`:

```bash
DB_TYPE=sqlite DB_FILE=/tmp/inventory-demo.db npm run import-excel -- ../g.xlsx --clean
DB_TYPE=sqlite DB_FILE=/tmp/inventory-demo.db npm start
```

In another terminal, run `cd client && npm run dev` from the project root and open `http://localhost:5173`. Select a category tab, click a quantity, save it, then reload to verify persistence. The Vite development proxy connects to the backend on port 3000. `/tmp/inventory-demo.db` is sample data only; choose a persistent path if you want to keep it beyond temporary-file cleanup.

### Backup and restore
- `GET /api/backup` - Downloads all inventory data (categories, shelves, boxes, field options, every item table and location photos) as one JSON file. Add `?accounts=1` to include accounts, access levels, linked Google accounts and access settings (with password hashes).
- `POST /api/backup/restore` - Replaces all inventory data with an uploaded backup. Send the file as the raw request body with `Content-Type: application/octet-stream`. The restore runs in one transaction, so a failed restore leaves your data unchanged. Add `?accounts=1` to replace the accounts from the file too (everybody is signed out afterwards).

Both need an **administrator** and are on the **Manage → 💾 Backup** tab (cog menu → Backup & restore). See [Login, accounts and settings](#login-accounts-and-settings).

### Categories
- `GET /api/categories` - List all categories
- `POST /api/categories` - Create category
- `DELETE /api/categories/:id` - Delete category

### Storage (Shelves & Boxes)
Under `/api/locations`: shelves (`GET/POST /shelves`, `PUT/DELETE /shelves/:id`, `PUT /shelves/:id/move-boxes`) and boxes (`GET/POST /boxes`, `PUT/DELETE /boxes/:id`, `PUT /boxes/:id/move`). See the [API reference](docs/API.md) for these, field options, photos, sign-in, accounts and settings.

## Environment Variables

Create `.env` in the `server/` directory (`.env.example` is provided):

```env
# Choose which database to use
DB_TYPE=sqlite          # Options: 'sqlite' or 'postgres'

# SQLite (when DB_TYPE=sqlite)
DB_FILE=inventory.db    # Path to SQLite database file

# PostgreSQL (when DB_TYPE=postgres)
DB_HOST=localhost
DB_USER=inventory_user
DB_PASSWORD=password
DB_NAME=inventory_db
DB_PORT=5432

# Server settings
PORT=3000
NODE_ENV=development

# Other websites that may call the API from a browser (comma separated). Leave empty (the default)
# when the web app and the API share one address, which is how the provided nginx and Helm setups work.
CORS_ORIGINS=
```

The server sends security headers (via `helmet`), and only accepts backup and photo uploads sent as
`application/octet-stream`, `application/json` or an image type, so another website cannot upload to it
with a plain form. Login is **off by default** (everyone is an administrator): turn it on under Settings, see [Login, accounts and settings](#login-accounts-and-settings), and use a strong `DB_PASSWORD`.

### Switching Databases

**Using SQLite (default - no setup needed):**
```env
DB_TYPE=sqlite
DB_FILE=inventory.db
```

**Using PostgreSQL (your K8s cluster):**
```env
DB_TYPE=postgres
DB_HOST=your-pg-host
DB_USER=your_user
DB_PASSWORD=your_password
DB_NAME=your_db
DB_PORT=5432
```

Just change the `DB_TYPE` variable and restart the server!

## Database Schema

Supports both **SQLite** and **PostgreSQL** with identical schema:

```
shelves (1) ──→ (n) boxes ──→ (n) items ──→ categories
                                 └─→ parameters (JSON)
```

**Tables:**
- **shelves**: Physical storage locations (T01, S11, etc.)
- **boxes**: Containers within shelves, identified by Storage ID (S11-B01, T01-B04, etc.)
- **items**: Individual inventory items with polymorphic parameters
- **categories**: Item type categories (Screws, Nuts, etc.)
- **catalog_enums**: Reference data for dropdowns (sizes, colors, companies, etc.)

**Storage:**
- **SQLite**: Single `inventory.db` file in project root
- **PostgreSQL**: Full relational database in your K8s cluster

Quantities use `INTEGER` columns in PostgreSQL and new SQLite tables. Existing SQLite tables keep their column affinity but their stored quantities are rounded down and application writes enforce whole numbers. Excel imports round fractional quantities down (`1.5` becomes `1`); API and item-editor writes reject fractions. Dimensions such as ID, OD, and thickness retain decimal precision.

Existing PostgreSQL floating/numeric quantity columns are converted to `INTEGER` automatically on backend startup or with `cd server && npm run migrate`, explicitly rounding down with `floor(quantity)`. SQLite migrations also round existing fractional quantities down. Whole-number values and defaults are preserved. Back up first: discarded fractional parts cannot be recovered by reversing the migration. Values outside PostgreSQL's integer range cause migration failure instead of silently overflowing.

## Customization

### Add New Item Type
1. Create a new sheet in Excel with your data
2. Add row parsing in `server/utils/importExcel.js`
3. Create new category: `await Category.create('Your Type')`
4. Store item-specific data in the `parameters` JSON field

### Modify Parameters for an Item Type
Edit the `parameters` object in `importExcel.js` for each item type:

```javascript
parameters: {
  size: row['Size'],
  custom_field: row['Custom Field'],
  another_field: row['Another Field']
}
```

### Add Frontend Fields
Update Vue components in `client/src/views/ItemsView.vue` to display custom parameters based on `item_type`.

## Troubleshooting

### Database Connection Error
```bash
# Check PostgreSQL is running
# If using Docker:
docker ps
# If using local install:
psql -U inventory_user -d inventory_db
```

### Excel Import Fails
- Ensure `Generic Items Storage.xlsx` is in the project root
- Check that PostgreSQL is running and migrations completed
- Run: `node scripts/analyze-excel.js` to debug Excel structure

### Port Already in Use
- Backend (3000): `npm run dev -- --port 3001`
- Frontend (5173): `npm run dev -- --port 5174`

## Next Steps

1. Import your inventory (`npm run import-excel`) or start adding items in the app.
2. Set up shelves and boxes under **Manage Locations**, and optionally photos of your storage.
3. Turn on login under **Settings** once you have created an administrator account, and set up backups.
4. Read the [user guide](docs/USER-GUIDE.md).

## Contributors

- [@varet80](https://github.com/varet80) - author and maintainer

See [CONTRIBUTING.md](CONTRIBUTING.md) to get involved.

## License

GNU Affero General Public License v3.0 (AGPL-3.0), see [LICENSE](LICENSE). If you run a modified version of StowFinder as a network service, you must offer its users the source code of your changes.

## Support

Need help? Check:
1. Logs in terminal output
2. Database with: `psql -U inventory_user -d inventory_db`
3. API health: `curl http://localhost:3000/api/health`

---

**Built with ❤️ for your hobby**
