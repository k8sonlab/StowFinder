# Inventory Helm chart

Helm chart for [Inventory](https://github.com/k8sonlab/inventory), a self-hosted app for cataloguing shelves, boxes and items (with photos, search, backup and optional Google / OpenID Connect sign-in). It deploys:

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
kubectl create namespace inventory
kubectl -n inventory create secret generic inventory-db --from-literal=password='<a strong password>'

helm install inventory oci://ghcr.io/k8sonlab/inventory/inventory --version <x.y.z> \
  -n inventory -f my-values.yaml
```

Find the available versions on the [Artifact Hub page](https://artifacthub.io/packages/helm/inventory/inventory) or the [releases](https://github.com/k8sonlab/inventory/releases). Upgrade with `helm upgrade` and the same values file; database migrations run automatically when the backend starts. Take a backup first (Settings, Backup & restore).

To try it without a Gateway:

```bash
helm install inventory oci://ghcr.io/k8sonlab/inventory/inventory --version <x.y.z> -n inventory --set httpRoute.enabled=false
kubectl -n inventory port-forward svc/inventory-frontend 8080:80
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
  hostname: inventory.example.com
  parentRefs:
    - { name: my-gateway, namespace: gateway-system, sectionName: https }
```

Note that `backend.env` replaces the default list, so keep `NODE_ENV` and `PORT` in it.

## Security

Out of the box **there is no login and everyone is an administrator**. After installing, open the app, go to **Settings**, create an administrator account and turn on **Require login**. Put the app behind HTTPS if it is reachable from outside your network. Google / OpenID Connect sign-in is configured with the `PUBLIC_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and optional `OIDC_ISSUER` environment variables under `backend.env` (take the secret from a Secret).

## Verify the chart signature

Release charts are signed with [cosign](https://github.com/sigstore/cosign) (keyless, through GitHub Actions), and the chart values are validated by a `values.schema.json`, so a mistyped value fails at `helm install` instead of at runtime. To verify a chart before installing it:

```bash
cosign verify ghcr.io/k8sonlab/inventory/inventory:<x.y.z> \
  --certificate-identity-regexp '^https://github.com/k8sonlab/inventory/\.github/workflows/release\.yml@' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

## Values

| Key | Default | Description |
| --- | --- | --- |
| `global.environment` | `production` | Environment label |
| `nameOverride`, `fullnameOverride` | unset | Override resource names |
| `frontend.enabled` | `true` | Deploy the frontend |
| `frontend.replicaCount` | `2` | Frontend replicas (ignored when autoscaling is on) |
| `frontend.image.repository` | `ghcr.io/k8sonlab/inventory-client` | Frontend image |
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
| `backend.image.repository` | `ghcr.io/k8sonlab/inventory-server` | Backend image |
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
| `httpRoute.hostname` | `inventory.example.com` | Hostname to route |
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

Image tags default to the chart's `appVersion`. See [`values.yaml`](https://github.com/k8sonlab/inventory/blob/main/helm/inventory/values.yaml) for the full file with comments.

## More documentation

- [Installation guide](https://github.com/k8sonlab/inventory/blob/main/docs/INSTALL.md)
- [User guide](https://github.com/k8sonlab/inventory/blob/main/docs/USER-GUIDE.md)
- [API reference](https://github.com/k8sonlab/inventory/blob/main/docs/API.md)
- [Deployment notes](https://github.com/k8sonlab/inventory/blob/main/DEPLOYMENT.md)
- [Report an issue](https://github.com/k8sonlab/inventory/issues)

Licensed under Apache-2.0.
