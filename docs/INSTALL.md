# Installation guide

StowFinder runs as two parts: a **web container** (nginx serving the Vue app and proxying `/api`) and an **API container** (Node.js + Express). Data lives in **PostgreSQL** (recommended) or a **SQLite** file.

| You want to... | Use |
| --- | --- |
| Try it or develop on it | [Local, SQLite](#1-local-sqlite) |
| Run it on one machine | [Docker Compose](#2-docker-compose) |
| Run it in a cluster | [Helm on Kubernetes](#3-kubernetes-with-helm) |

Requirements: Node.js 24 (22+ works) and npm 10+ for local runs; Docker for Compose; Kubernetes 1.24+ and Helm 3.10+ for Helm. PostgreSQL 15+ is optional.

> **Choose PostgreSQL for anything with more than one API replica.** SQLite (via sql.js) holds the whole database in each process's memory and writes it to a single file, so several replicas would overwrite each other. Use SQLite only with exactly one API process.

## 1. Local, SQLite

```bash
git clone https://github.com/k8sonlab/stowfinder.git && cd stowfinder
cd server && npm install && cp .env.example .env
cd ../client && npm install
```

Start the API and the web app in two terminals:

```bash
cd server && npm run dev     # API on http://localhost:3000, creates inventory.db and runs migrations
cd client && npm run dev     # web app on http://localhost:5173 (proxies /api to port 3000)
```

Open <http://localhost:5173>. The app starts empty; add shelves, boxes and items in the UI (see the [user guide](./USER-GUIDE.md)), or [import an Excel workbook](#importing-an-excel-workbook).

## 2. Docker Compose

```bash
cd docker
cp .env.example .env     # then set DB_PASSWORD in .env to a strong password
docker-compose up --build
```

This starts PostgreSQL, the API and the web app (the same nginx image as production, which proxies `/api` to the API); open <http://localhost:5173>. The database password comes from `docker/.env` (`DB_PASSWORD`, required); PostgreSQL is only published on `127.0.0.1`. Set the password before the first start, because PostgreSQL keeps the one it was first created with.

## 3. Kubernetes with Helm

Release charts and images are published to GHCR on every release:

- `oci://ghcr.io/k8sonlab/stowfinder/stowfinder` (chart)
- `ghcr.io/k8sonlab/stowfinder-server`, `ghcr.io/k8sonlab/stowfinder-client` (images)

### Create the database secret

```bash
kubectl create namespace stowfinder
kubectl -n stowfinder create secret generic inventory-db --from-literal=password='<a strong password>'
```

### Write a values file

```yaml
# my-values.yaml
backend:
  env:
    - { name: NODE_ENV, value: production }
    - { name: PORT, value: "3000" }
    - { name: DB_TYPE, value: postgres }
    - { name: DB_HOST, value: my-postgres.example.svc }
    - { name: DB_PORT, value: "5432" }
    - { name: DB_NAME, value: inventory }
    - { name: DB_USER, value: inventory }
    - { name: DB_SSL, value: disable }      # omit if your server has TLS
    - name: DB_PASSWORD
      valueFrom: { secretKeyRef: { name: inventory-db, key: password } }
persistence:
  enabled: false                             # not needed with PostgreSQL
httpRoute:
  hostname: stowfinder.example.com
  parentRefs:
    - { name: my-gateway, namespace: gateway-system, sectionName: https }
```

### Install

```bash
helm install stowfinder oci://ghcr.io/k8sonlab/stowfinder/stowfinder --version <x.y.z> \
  -n stowfinder -f my-values.yaml
kubectl -n stowfinder get pods
```

Without a Gateway API controller, set `httpRoute.enabled=false` and expose the `stowfinder-frontend` Service (port 80) with your own Ingress, or test with `kubectl -n stowfinder port-forward svc/stowfinder-frontend 8080:80`.

More chart options, scaling, logging and troubleshooting are in [DEPLOYMENT.md](../DEPLOYMENT.md). Upgrade with `helm upgrade` using the same values file; database migrations run automatically when the API starts.

## Configuration reference

All settings are environment variables of the API.

| Variable | Default | Meaning |
| --- | --- | --- |
| `DB_TYPE` | `sqlite` | `sqlite` or `postgres` |
| `DB_FILE` | `inventory.db` | SQLite file path (relative to the working directory) |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | `localhost`, `5432`, `inventory_db`, `inventory_user`, `password` | PostgreSQL connection. Always set a strong password |
| `DB_SSL` | TLS on | `disable` turns TLS off for PostgreSQL |
| `PORT` | `3000` | API port |
| `NODE_ENV` | `development` | Use `production` in deployments |
| `CORS_ORIGINS` | empty | Extra browser origins allowed to call the API (not needed behind the bundled nginx) |
| `PUBLIC_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_ISSUER` | unset | Optional Google / OpenID Connect sign-in, see the [README](../README.md#sign-in-with-google) |

## Securing the install

Out of the box **there is no login and everyone is an administrator**. After installing, open the app, go to **Settings**, create an administrator account and turn on **Require login** (or set the visitor level to Read). If the app is reachable from outside your network, also put it behind HTTPS (the Android install and secure cookies need it).

## Importing an Excel workbook

Optional, for migrating an existing spreadsheet (sheets such as Shelves, Boxes, Screws, Nut, Bearings; see the README's *Data Structure*). From `server/`, with the same `DB_*` variables as the API:

```bash
npm run import-excel -- ../my-inventory.xlsx            # add to existing data
npm run import-excel -- ../my-inventory.xlsx --clean    # replace everything (back up first)
```

## Backups and upgrades

- In the app: **Settings (cog) → Backup & restore** downloads one JSON file with all data and photos; restoring replaces current data. Administrators only.
- Take a backup before every upgrade. With PostgreSQL also use your normal `pg_dump` routine.
