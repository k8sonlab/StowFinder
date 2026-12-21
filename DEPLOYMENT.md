# StowFinder - Kubernetes Deployment Guide

## Overview

This guide covers deploying the StowFinder to Kubernetes using Helm charts. The deployment consists of:
- **Frontend**: Vue.js 3 + Vite, served via Nginx (2+ replicas with auto-scaling)
- **Backend**: Node.js + Express, running the API server (1 replica by default; more need PostgreSQL)
- **Storage**: Persistent volume for SQLite database
- **Networking**: Gateway API with HTTPRoute support for frontend access
- **CI/CD**: GitHub Actions workflows for tests, versioning and publishing images and the chart to GHCR

## Prerequisites

- Kubernetes cluster (1.24+)
- Helm 3.10+
- kubectl configured with cluster access
- GitHub repository with Actions enabled
- Container registry access (GHCR by default)

## Project Structure

```
.
├── helm/
│   └── stowfinder/
│       ├── Chart.yaml                 # Helm chart metadata
│       ├── values.yaml                # Default values
│       └── templates/
│           ├── _helpers.tpl           # Template helpers
│           ├── backend.yaml           # Backend deployment & service
│           ├── frontend.yaml          # Frontend deployment & service
│           ├── httproute.yaml         # Gateway API HTTPRoute
│           ├── hpa.yaml               # Horizontal Pod Autoscaling
│           └── pvc.yaml               # Persistent Volume Claim
├── .github/workflows/
│   ├── ci.yml                         # Server and client tests, lint, coverage
│   ├── pr-title.yml                   # Checks the PR title follows Conventional Commits
│   ├── tag-release.yml                # Picks the next version on merge to main
│   └── release.yml                    # Builds images and pushes the Helm chart to GHCR
├── client/
│   ├── Dockerfile                     # Frontend container image
│   └── nginx.conf                     # Nginx configuration
├── server/
│   └── Dockerfile                     # Backend container image
└── README.md
```

## Deployment Steps

### 1. Prerequisites Setup

```bash
# Install Helm
curl https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash

# Verify Helm installation
helm version

# Verify kubectl access
kubectl cluster-info
```

### 2. Gateway API Setup (for HTTPRoute)

If your cluster uses Istio or another Gateway Controller:

```bash
# For Istio
kubectl apply -f https://raw.githubusercontent.com/istio/istio/release-1.18/samples/bookinfo/gateway-api/sample-apps-mtls.yaml

# Or configure your gateway:
kubectl apply -f - <<EOF
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: inventory-gateway
  namespace: default
spec:
  gatewayClassName: istio
  listeners:
  - name: http
    port: 80
    protocol: HTTP
    allowedRoutes:
      namespaces:
        from: All
EOF
```

### 3. Deploy with Helm

#### Option A: Default Deployment

```bash
# Install the published chart from GHCR (OCI, so there is no `helm repo add`)
helm install stowfinder oci://ghcr.io/k8sonlab/stowfinder --version <x.y.z> \
  --namespace stowfinder \
  --create-namespace

# Or install from a checkout of this repository
helm install stowfinder ./helm/stowfinder \
  --namespace stowfinder \
  --create-namespace

# Or upgrade existing release
helm upgrade --install stowfinder ./helm/stowfinder \
  --namespace stowfinder \
  --create-namespace
```

#### Option B: Custom Configuration

```bash
# Override default values
helm install stowfinder ./helm/stowfinder \
  --namespace stowfinder \
  --create-namespace \
  --set frontend.replicaCount=3 \
  --set backend.replicaCount=3 \
  --set frontend.image.tag=v1.0.0 \
  --set backend.image.tag=v1.0.0 \
  --set httpRoute.hostname=stowfinder.example.com
```

### 4. Verify Deployment

Configure Gateway attachments through `httpRoute.parentRefs` in your Helm values:

```yaml
httpRoute:
  parentRefs:
    - group: gateway.networking.k8s.io
      kind: Gateway
      name: inventory-gateway
      namespace: default
      sectionName: http
```

The chart renders this list directly, supporting multiple parents and optional fields such as `namespace`, `sectionName`, and `port`. An omitted namespace refers to the HTTPRoute's namespace. The former `httpRoute.gatewayName` setting is no longer used.

```bash
# Check deployment status
kubectl get deployments -n stowfinder
kubectl get pods -n stowfinder
kubectl get services -n stowfinder

# View HTTPRoute
kubectl get httproutes -n stowfinder
kubectl describe httproute stowfinder-frontend -n stowfinder

# Check pod logs
kubectl logs -n stowfinder -l component=backend
kubectl logs -n stowfinder -l component=frontend

# Port forward to test locally
kubectl port-forward -n stowfinder svc/stowfinder-frontend 8080:80
kubectl port-forward -n stowfinder svc/stowfinder-backend 3000:3000

# Navigate to http://localhost:8080
```

### 5. GitHub Actions CI/CD Setup

The workflows automatically:
1. **CI** runs server and client tests, lint and coverage on pull requests and pushes to `main`
2. **PR Title** checks that the title follows Conventional Commits, because the squash-merged title decides the release
3. **Tag Release** picks the next version when a PR is merged to `main`: `feat:` bumps minor, `fix:` and `perf:` bump patch, and other types do not release
4. **Build and Release** builds and pushes the server and client images and the Helm chart to GHCR for the new tag

Nothing deploys to your cluster automatically: install or upgrade with `helm` (see above).

#### Workflow Triggers

- **Pull requests to main** → CI and PR Title
- **Push to main** → CI and Tag Release
- **Tag `vX.Y.Z`** (or a manual run) → Build and Release
- **Pull requests to and pushes on `v2`** → CI (no release)
- **Push to `v2` with `(beta)` or `(rc)` in the PR title scope**, or a manual run of Pre-release on `v2` → pre-release tag, then Build and Release

#### Required Secrets (Optional - uses GITHUB_TOKEN by default)

For private registries, add to GitHub Secrets:
```bash
REGISTRY_USERNAME=your-username
REGISTRY_PASSWORD=your-token
```

#### Manual Trigger (if needed)

```bash
# Rebuild and publish the images and chart for an existing tag
gh workflow run release.yml --ref vX.Y.Z
```

#### Pre-releases (testing on a separate system)

Work for the next major version is merged into the long-lived `v2` branch. Merging there does not create a stable release. A build for testing is published automatically when the squash-merged PR title carries a **switch** in its scope, the same way `feat`/`fix` decide releases on `main`:

| PR title on `v2` | Result |
|---|---|
| `feat(beta): add custom categories` | next `2.0.0-beta.N` (work in progress) |
| `fix(items,beta): keep quantity` | next `2.0.0-beta.N` (the switch can sit among other scopes) |
| `fix(rc): correct the migration` | next `2.0.0-rc.N` (feature complete, only fixes remain) |
| `chore(rc): cut a release candidate` | next `2.0.0-rc.N`, with no code change |
| `feat: add field builder` (no switch) | no build |

The number counts up separately for beta and rc, starting at 1. The version is based on the next major after the last stable release. A beta sorts before an rc, which sorts before the final release.

You can also publish an exact version by hand:

```bash
gh workflow run prerelease.yml --ref v2 -f version=2.0.0-beta.1
```

Either way it creates a GitHub pre-release and builds the server and client images and the Helm chart with that version. The stable `latest` and `X.Y` image tags and the stable version counter are not touched. Install it on a test system with its own database:

```bash
helm install stowfinder-beta oci://ghcr.io/k8sonlab/stowfinder --version 2.0.0-beta.1
```

## Container Images

### Container logging

Both the production Nginx frontend and Express backend write one JSON access-log line per request to stdout, including health probes and failed requests. Logs include timestamp, method, path (without query strings), status, duration, and direct peer address. Backend duration is in milliseconds; Nginx duration is in seconds and also includes bytes sent. Backend aborted responses use log status 499.

Backend query-count and SQL debug output is suppressed when `NODE_ENV=production`, but remains available in development. Startup, migration/import progress, and error messages are retained. Errors use stderr; access logs use stdout. Request bodies, authorization headers, and query parameters are not included in access logs. Peer addresses identify the direct proxy when requests pass through Nginx or a gateway.

View logs with `kubectl logs -n stowfinder -l component=backend` or `kubectl logs -n stowfinder -l component=frontend`. The production frontend uses the configuration embedded in its image; the chart's optional Nginx ConfigMap includes the same logging directives.

### Backend Image (Node.js Alpine)

- **Base**: `node:24-alpine`
- **Container user**: unprivileged `node` (UID/GID 1000). The Helm chart sets `fsGroup: 1000` so mounted volumes are writable; adjust `backend.podSecurityContext` if your storage class needs different ownership.
- **Shutdown**: handles `SIGTERM` (Kubernetes) and `SIGINT`: stops accepting connections, finishes in-flight requests, saves/closes the database, then exits (forced after 25 s).
- **Errors**: unexpected and database errors return a generic message; details are logged to stderr.
- **Port**: 3000
- **Liveness / container healthcheck**: `/healthz` (HTTP 200, independent of database connectivity)
- **Readiness**: `/healthz/ready` (HTTP 200 for SQLite or reachable PostgreSQL; HTTP 503 if configured PostgreSQL is unavailable). PostgreSQL connections and readiness queries each time out after 2 seconds; the readiness probe timeout is 5 seconds.
- **Database**: SQLite at `/data/inventory.db`
- **Environment**: NODE_ENV=production

### Frontend Image (Nginx Alpine)

- **Base**: `nginx:alpine`
- **Container port**: 5174 (Nginx, container healthcheck, and Kubernetes probes)
- **Service port**: 80, forwarded to container port 5174
- **Container user**: Unchanged (root). The unprivileged listening port prepares for a future non-root setup; Nginx PID/cache permissions still need configuration before changing the user.
- **API Proxy**: `/api/*` → backend service
- **SPA Routing**: Fallback to `index.html`
- **Caching**: Static assets cached for 1 year
- **Health**: `/health` endpoint

## Single Container Alternative

If you prefer a monolithic approach, you could:

```dockerfile
# All-in-one image
FROM node:24-alpine
RUN apk add --no-cache nginx
COPY server/ /app/server
COPY client/ /app/client
RUN cd /app/client && npm run build
RUN cd /app/server && npm ci --production
EXPOSE 80 3000
CMD sh -c "nginx & node server/server.js"
```

**Tradeoffs**:
- ✅ Single image to manage
- ❌ Cannot scale frontend separately
- ❌ Cannot update frontend without restarting backend
- ❌ Larger image size
- ❌ Harder to maintain

**Recommendation**: Keep 2 separate images for production.

## Scaling & Autoscaling

### Manual Scaling

```bash
# Scale backend to 5 replicas
kubectl scale deployment stowfinder-backend -n stowfinder --replicas=5

# Scale frontend to 3 replicas
kubectl scale deployment stowfinder-frontend -n stowfinder --replicas=3
```

### Autoscaling (Horizontal Pod Autoscaler)

The frontend has HPA enabled by default (2-5 replicas, 70% CPU target). The backend runs one replica with HPA off, because the default SQLite database cannot be shared; enable `backend.autoscaling` only together with PostgreSQL (`DB_TYPE=postgres`).

```bash
# View HPA status
kubectl get hpa -n stowfinder
kubectl describe hpa stowfinder-backend-hpa -n stowfinder

# Adjust scaling
helm upgrade stowfinder ./helm/stowfinder \
  --set backend.autoscaling.maxReplicas=10 \
  --set frontend.autoscaling.maxReplicas=8
```

## Storage & Persistence

### Database Persistence

```bash
# Check PVC
kubectl get pvc -n stowfinder
kubectl describe pvc stowfinder-pvc -n stowfinder

# Mount options
- Storage Class: standard (configurable)
- Size: 5Gi (configurable)
- Mount Path: /data in backend pod
```

### Backup and restore

The simplest and safest way, for SQLite and PostgreSQL alike, is the app itself: an administrator opens cog menu → **Admin → Backup & restore** and downloads the JSON file (tick *Include accounts, access levels and settings* if you want accounts too, and keep that file secret). **Restore** on the same page replaces all data in one transaction. Do this before every upgrade.

With **PostgreSQL**, also back the database up with your normal tooling (`pg_dump`, managed snapshots). With **SQLite** you can copy the file as well:

```bash
# Copy database from pod
kubectl cp stowfinder/stowfinder-backend-xxx:/data/inventory.db ./inventory-backup.db -n stowfinder
```

## Production checklist

Before you let other people use it:

1. **Several replicas need PostgreSQL.** SQLite is one file on one volume; use `DB_TYPE=postgres` for more than one backend pod. Photos and sessions are in the database, so replicas share them.
2. **Serve it over HTTPS** at the gateway. The sign-in cookie is marked `Secure` when the gateway reports the request as HTTPS (`X-Forwarded-Proto`), and the Android app only installs over HTTPS.
3. **Create an administrator, then turn login on** (Settings). Until then, visitors have the access level set under Settings, which is *Admin* by default.
4. **Optional Google sign-in:** set `PUBLIC_URL`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` (the secret from a Kubernetes Secret) under `backend.env`, see `values.yaml` and the [README](README.md#sign-in-with-google).
5. **Collect the logs.** Access and audit lines are JSON on stdout (README: *Logging and audit trail*); pods are ephemeral.
6. **Probes:** liveness `/healthz`, readiness `/healthz/ready` (already set in the chart).
7. **Back up** (above), and try a restore once on a scratch instance so you know it works.

## Troubleshooting

### Pod Stuck in Pending

```bash
kubectl describe pod <pod-name> -n stowfinder
# Check: PVC status, node resources, image pulls
```

### CrashLoopBackOff

```bash
kubectl logs <pod-name> -n stowfinder
# Check: Application logs, missing environment variables, port conflicts
```

### Service Not Accessible

```bash
# Verify HTTPRoute
kubectl describe httproute stowfinder-frontend -n stowfinder

# Check service endpoints
kubectl get endpoints -n stowfinder

# Test connectivity
kubectl run -it --rm debug --image=alpine --restart=Never -- sh
# Inside: wget http://stowfinder-frontend:80
```

### Database Locked

```bash
# Restart backend pods (might be necessary if DB is corrupted)
kubectl rollout restart deployment/stowfinder-backend -n stowfinder
```

## Monitoring & Logging

### View Logs

```bash
# Real-time logs
kubectl logs -f -n stowfinder -l component=backend

# Last 100 lines
kubectl logs --tail=100 -n stowfinder -l component=frontend

# All pods in namespace
kubectl logs -n stowfinder --all-containers=true -l app.kubernetes.io/name=inventory
```

### Monitoring Integration (Optional)

For Prometheus/Grafana:
1. Add ServiceMonitor resources
2. Configure metrics endpoints in deployment
3. Update Helm templates with `--metrics` flags

## Undeployment

```bash
# Delete entire release
helm uninstall stowfinder -n stowfinder

# Delete namespace (removes all resources)
kubectl delete namespace stowfinder

# Delete PVC separately if needed
kubectl delete pvc stowfinder-pvc -n stowfinder
```

## Next Steps

1. Update `values.yaml` with your registry and hostname
2. Configure GitHub repository secrets (if using private registry)
3. Push code to `main` branch to trigger CI/CD
4. Monitor GitHub Actions workflows
5. Verify deployment with `kubectl get all -n stowfinder`
6. Access frontend at your configured hostname

## Support

For issues:
1. Check pod logs: `kubectl logs <pod-name> -n stowfinder`
2. Describe pod: `kubectl describe pod <pod-name> -n stowfinder`
3. Check events: `kubectl get events -n stowfinder`
4. Review GitHub Actions logs in repository > Actions tab
