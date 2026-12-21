# StowFinder Helm chart

Helm chart for **StowFinder**, a self-hosted **storage organizer** for the things you keep in boxes: screws, nuts, bearings, batteries, cables, RC parts, oils and anything else in your workshop, garage or home.

> **Not a Kubernetes inventory, and not an IT asset tracker.** Despite the name and where it runs, StowFinder does not list or audit your cluster's resources, nodes, images or workloads, and it does not track computers, licenses, serial numbers or other IT assets (a CMDB). It is a small web app that answers one everyday question: *"Where did I put that M3 screw, and do I still have any?"* Kubernetes (and this chart) is only how you host it.

## What is StowFinder?

You describe your physical storage once, then record what is in it:

```
Location  ->  Container  ->  Items
S01           S01-B01      M3x10 screws, qty 40
"Kallax"      S01-B02      CR2032 batteries, qty 6
```

- A **location** is a place, such as `S01` ("Brown Kallax").
- A **container** (a box, a drawer, a tray) lives in one location and gets a **Storage ID** such as `S01-B02` (location code + container number) that you can print on a label.
- An **item** is stored in one container and has a quantity and notes.

Every item belongs to a **category**, and each category has its own fields, so a screw has size, length, head and drive type, while a battery has size, company, capacity and expiry date. You define the categories and fields yourself: text, dropdown, yes/no, expiry date, whole number or decimal.

### Categories

A fresh install starts with these built-in categories, which you can rename, change or delete:

| Category | What you record |
| --- | --- |
| Screws | name, size, length, head type, drive type, thread type, colour, material |
| Nuts | name, size, type, colour, whether it has a washer |
| Washers | inner and outer diameter, thickness, subtype, material |
| Bearings | inner and outer diameter, thickness, type, seal type, width, flanged |
| RC Parts | name, company, model, item code |
| Oils / Pastes | name, company, type, characteristics |
| Batteries | size, company, model, type, capacity (mAh), rechargeable, expiration date |
| Cables | name, cable type, connector on each end, length, gauge, colour, company |
| Other Items | free-form: a type, name, size and company for anything that does not fit above |

Add your own under cog menu → **Categories**: pick an emoji, add fields, and mark the ones that name an item as important or required, and drag them into the order you want. Dropdowns can be extended on the spot with a `-- New entry --` choice, so you never leave a half-filled form. Upgrading from 1.x? See [Upgrading to 2.0](https://github.com/k8sonlab/StowFinder/blob/main/docs/UPGRADE-2.0.md).

### What you can do with it

- **Find things fast:** a list of categories (with emoji) next to the items, search across everything by name, every field value and notes, sortable columns.
- **Keep counts right:** change a quantity inline; if two people edit the same item, the second one is asked to review instead of overwriting.
- **Add in bulk:** an "Add Multiple" table for sorting a new delivery.
- **Organise locations:** manage locations and containers, move containers between locations and print fresh labels.
- **Location photos:** upload a photo of a wall or shelf unit, draw a square over each location or container, and tap it later to see what is stored there. Photos live in the database, so several replicas work.
- **Share safely:** optional login with Read, Write and Admin levels, plus optional Google / OpenID Connect sign-in.
- **Back up everything:** one JSON file with all data and photos, restorable in a single step. The server image also has a command line tool (`status`, `backup`, `restore`, `merge`, `cleanup`) for checking and repairing a database.
- **Use it like an app:** light and dark themes, a mobile-friendly UI and installable on Android (PWA).
- **Operate it:** a REST API, health endpoints, and JSON access and audit logs for every change.

See the [user guide](https://github.com/k8sonlab/stowfinder/blob/main/docs/USER-GUIDE.md) for a walkthrough.

## What this chart deploys

- a **frontend** (nginx serving the Vue app and proxying `/api`),
- a **backend** (Node.js + Express API),
- an optional PersistentVolumeClaim, HorizontalPodAutoscalers and a Gateway API `HTTPRoute`.

## Requirements

- Kubernetes 1.24+ and Helm 3.10+
- A Gateway API controller if you use the bundled `HTTPRoute` (otherwise set `httpRoute.enabled=false` and bring your own Ingress)
- PostgreSQL 15+ if you want more than one backend replica (recommended)

## Install

The chart is published as an OCI artifact on GHCR:

```bash
kubectl create namespace stowfinder
kubectl -n stowfinder create secret generic inventory-db --from-literal=password='<a strong password>'

helm install stowfinder oci://ghcr.io/k8sonlab/stowfinder --version <x.y.z> \
  -n stowfinder -f my-values.yaml
```

Find the available versions on the [Artifact Hub page](https://artifacthub.io/packages/helm/stowfinder/stowfinder) or the [releases](https://github.com/k8sonlab/stowfinder/releases). Upgrade with `helm upgrade` and the same values file; database migrations run automatically when the backend starts. Take a backup first (Settings, Backup & restore).

To try it without a Gateway:

```bash
helm install stowfinder oci://ghcr.io/k8sonlab/stowfinder --version <x.y.z> -n stowfinder --set httpRoute.enabled=false
kubectl -n stowfinder port-forward svc/stowfinder-frontend 8080:80
```

## SQLite or PostgreSQL

| | SQLite (default) | PostgreSQL (recommended) |
| --- | --- | --- |
| Setup | none | an external database and a Secret |
| Backend replicas | **exactly 1** (the database is held in each process's memory and written to one file, so replicas would overwrite each other) | any number, autoscaling allowed |
| Storage | `persistence.enabled=true` (a PVC mounted at `persistence.path`) | `persistence.enabled=false` |

### PostgreSQL values example

```yaml
backend:
  env:
    - { name: NODE_ENV, value: production }
    - { name: PORT, value: "3000" }
    - { name: DB_TYPE, value: postgres }
    - { name: DB_HOST, value: my-postgres.example.svc }
    - { name: DB_PORT, value: "5432" }
    - { name: DB_NAME, value: inventory }
    - { name: DB_USER, value: inventory }
    - { name: DB_SSL, value: disable }      # omit if your server uses TLS
    - name: DB_PASSWORD
      valueFrom: { secretKeyRef: { name: inventory-db, key: password } }
persistence:
  enabled: false
httpRoute:
  hostname: stowfinder.example.com
  parentRefs:
    - { name: my-gateway, namespace: gateway-system, sectionName: https }
```

Note that `backend.env` replaces the default list, so keep `NODE_ENV` and `PORT` in it.

## Security

Out of the box **there is no login and everyone is an administrator**. After installing, open the app, go to **Settings**, create an administrator account and turn on **Require login**. Put the app behind HTTPS if it is reachable from outside your network. Google / OpenID Connect sign-in is configured with the `PUBLIC_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and optional `OIDC_ISSUER` environment variables under `backend.env` (take the secret from a Secret).

## Verify the chart signature

Release charts are signed with [cosign](https://github.com/sigstore/cosign) (keyless, through GitHub Actions), and the chart values are validated by a `values.schema.json`, so a mistyped value fails at `helm install` instead of at runtime. To verify a chart before installing it:

```bash
cosign verify ghcr.io/k8sonlab/stowfinder:<x.y.z> \
  --certificate-identity-regexp '^https://github.com/k8sonlab/stowfinder/\.github/workflows/release\.yml@' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

## Values

| Key | Default | Description |
| --- | --- | --- |
| `global.environment` | `production` | Environment label |
| `nameOverride`, `fullnameOverride` | unset | Override resource names |
| `frontend.enabled` | `true` | Deploy the frontend |
| `frontend.replicaCount` | `2` | Frontend replicas (ignored when autoscaling is on) |
| `frontend.image.repository` | `ghcr.io/k8sonlab/stowfinder-client` | Frontend image |
| `frontend.image.pullPolicy` | `IfNotPresent` | Image pull policy |
| `frontend.service.type` | `ClusterIP` | Service type |
| `frontend.service.port` | `80` | Service port |
| `frontend.service.targetPort` | `5174` | Container port |
| `frontend.resources` | 64Mi / 100m requests, 256Mi / 500m limits | Resource requests and limits |
| `frontend.autoscaling.enabled` | `true` | Enable the frontend HPA |
| `frontend.autoscaling.minReplicas` / `maxReplicas` | `2` / `5` | HPA bounds |
| `frontend.autoscaling.targetCPUUtilizationPercentage` | `70` | HPA CPU target |
| `backend.enabled` | `true` | Deploy the backend |
| `backend.replicaCount` | `1` | Backend replicas. Keep `1` with SQLite |
| `backend.image.repository` | `ghcr.io/k8sonlab/stowfinder-server` | Backend image |
| `backend.image.pullPolicy` | `IfNotPresent` | Image pull policy |
| `backend.service.type` | `ClusterIP` | Service type |
| `backend.service.port` / `targetPort` | `3000` / `3000` | Service and container port |
| `backend.resources` | 128Mi / 100m requests, 512Mi / 1000m limits | Resource requests and limits |
| `backend.autoscaling.enabled` | `false` | Enable the backend HPA (PostgreSQL only) |
| `backend.autoscaling.minReplicas` / `maxReplicas` | `2` / `5` | HPA bounds |
| `backend.autoscaling.targetCPUUtilizationPercentage` | `70` | HPA CPU target |
| `backend.env` | `NODE_ENV`, `PORT`, `LOG_LEVEL` | Backend environment variables (`DB_*`, `OIDC_*`, `PUBLIC_URL`, ...) |
| `backend.database.path` | `/data/inventory.db` | SQLite file (`DB_FILE`); keep it inside `persistence.path` |
| `backend.podSecurityContext` | non-root, UID/GID/fsGroup `1000` | Pod security context |
| `backend.securityContext` | no privilege escalation, drop `ALL` capabilities | Container security context |
| `httpRoute.enabled` | `true` | Create a Gateway API `HTTPRoute` |
| `httpRoute.hostname` | `stowfinder.example.com` | Hostname to route |
| `httpRoute.parentRefs` | `[]` | Gateways the route attaches to |
| `persistence.enabled` | `true` | Create a PVC for the SQLite file |
| `persistence.size` | `5Gi` | PVC size |
| `persistence.storageClass` | `standard` | Storage class |
| `persistence.path` | `/data` | Mount path |
| `healthCheck.backend.enabled` | `true` | Backend probes |
| `healthCheck.backend.path` / `readinessPath` | `/healthz` / `/healthz/ready` | Probe paths |
| `healthCheck.backend.readinessTimeoutSeconds` | `5` | Readiness timeout |
| `healthCheck.backend.initialDelaySeconds` / `periodSeconds` | `10` / `10` | Probe timing |
| `healthCheck.frontend.enabled` | `true` | Frontend probes |
| `healthCheck.frontend.initialDelaySeconds` / `periodSeconds` | `5` / `10` | Probe timing |

Image tags default to the chart's `appVersion`. See [`values.yaml`](https://github.com/k8sonlab/stowfinder/blob/main/helm/stowfinder/values.yaml) for the full file with comments.

## More documentation

- [Installation guide](https://github.com/k8sonlab/stowfinder/blob/main/docs/INSTALL.md)
- [User guide](https://github.com/k8sonlab/stowfinder/blob/main/docs/USER-GUIDE.md)
- [API reference](https://github.com/k8sonlab/stowfinder/blob/main/docs/API.md)
- [Deployment notes](https://github.com/k8sonlab/stowfinder/blob/main/DEPLOYMENT.md)
- [Report an issue](https://github.com/k8sonlab/stowfinder/issues)

Licensed under AGPL-3.0.
