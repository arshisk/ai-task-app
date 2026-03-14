# AI Task Processing Platform

A production-grade, cloud-native task processing platform built with **Next.js**, **Express**, **Python**, **MongoDB**, and **Redis**. Users submit text transformation jobs through a React dashboard; jobs are queued in Redis and executed asynchronously by auto-scaling Python Worker pods, with results persisted in MongoDB.

Infrastructure is fully declarative: Kubernetes manifests live in a separate infra repository, deployed via GitOps with **Argo CD**, and environment promotion is handled through **Kustomize overlays**.

---

## Architecture Diagram

```
                          ┌─────────────────────────────────────────┐
                          │         Kubernetes Cluster              │
                          │      Namespace: ai-task-platform        │
                          │                                         │
  Browser ──HTTPS──► NGINX Ingress ─┬─ / ──────► Frontend (Next.js)│
                          │         │                    │          │
                          │         └─ /api ──► Backend (Express)   │
                          │                        │         │      │
                          │                 writes │     enqueue    │
                          │                        ▼         ▼      │
                          │                    MongoDB     Redis    │
                          │                        ▲         │      │
                          │                 update │     blpop│     │
                          │                        │         ▼      │
                          │                    Worker (Python)      │
                          │                    replicas: 2–5 (HPA)  │
                          └─────────────────────────────────────────┘

  CI/CD:  GitHub Actions ──build/push──► Docker Hub
  GitOps: Argo CD watches ai-task-infra repo ──sync──► Cluster
```

**Data flow in 4 steps:**

1. **Auth** — User logs in; Backend issues a short-lived JWT (15 min) plus an `HttpOnly` refresh cookie (7 days).
2. **Create task** — Frontend sends `POST /api/tasks`; Backend writes the task to MongoDB (`status: pending`) and pushes a job to Redis.
3. **Process** — A Worker pod pulls the job via `BLPOP`, executes the transformation, and updates MongoDB (`status: success | failed`).
4. **Display** — Frontend polls `GET /api/tasks` and renders results on the dashboard.

---

## Tech Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Frontend | Next.js + React + TypeScript | 14 / 18 |
| Backend | Node.js + Express + TypeScript | 22 / 4.x |
| Worker | Python | 3.11 |
| Database | MongoDB (Mongoose ODM) | 7.0 |
| Queue | Redis | 7.2 |
| Container runtime | Docker | 24+ |
| Orchestration | Kubernetes | 1.29+ |
| GitOps | Argo CD | 2.x |
| Config management | Kustomize | 5.x |
| CI/CD | GitHub Actions | — |
| Ingress | NGINX Ingress Controller | 1.10+ |
| Auth | JSON Web Tokens (`jsonwebtoken`) | — |
| Validation | Zod | 3.x |
| HTTP security | Helmet, express-rate-limit, CORS | — |
| Logging | Pino (Node) / logging (Python) | — |

---

## Prerequisites

### Local Development

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) ≥ 24 with **Compose V2** enabled
- Git

### Kubernetes Deployment

- A Kubernetes cluster (local: [kind](https://kind.sigs.k8s.io/) or [minikube](https://minikube.sigs.k8s.io/); cloud: EKS / GKE / AKS)
- `kubectl` ≥ 1.29 configured against that cluster
- `kustomize` ≥ 5.0 (`brew install kustomize` or the embedded `kubectl kustomize`)
- NGINX Ingress Controller installed on the cluster
- Argo CD installed on the cluster (optional for manual deployments)
- Docker Hub account (or another registry) to push/pull images

### CI/CD

- GitHub repository with the following Actions secrets configured:

  | Secret | Description |
  |--------|-------------|
  | `DOCKERHUB_USERNAME` | Docker Hub username |
  | `DOCKERHUB_TOKEN` | Docker Hub access token |
  | `KUBECONFIG` | Base64-encoded kubeconfig (for manual deploy jobs) |

---

## Local Development

### 1. Clone the repository

```bash
git clone https://github.com/arshisk/ai-task-app.git
cd ai-task-app
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Edit `.env` with your values:

```env
# Backend
JWT_SECRET=your-super-secret-jwt-key-change-in-production
REFRESH_SECRET=your-super-secret-refresh-key-change-in-production
MONGO_URI=mongodb://mongo:27017/ai-task-platform
REDIS_URL=redis://redis:6379
PORT=4000
NODE_ENV=development

# Frontend
NEXT_PUBLIC_API_URL=http://localhost:4000
```

### 3. Start all services

```bash
docker compose up --build
```

This starts six containers in order:

| Container | Port | Description |
|-----------|------|-------------|
| `mongo` | 27017 | MongoDB data store |
| `redis` | 6379 | Redis queue |
| `backend` | 4000 | Express API (waits for Mongo + Redis) |
| `frontend` | 3000 | Next.js app (waits for Backend) |
| `worker` | — | Python task processor |

Open [http://localhost:3000](http://localhost:3000) to access the application.

### 4. Verify services are running

```bash
# Backend health check
curl http://localhost:4000/health

# MongoDB shell
docker compose exec mongo mongosh ai-task-platform

# Redis CLI
docker compose exec redis redis-cli ping
```

### 5. Stop and clean up

```bash
docker compose down          # stop containers, keep volumes
docker compose down -v       # stop containers AND delete volumes
```

---

## Kubernetes Deployment

All Kubernetes manifests live in the **infra repository**:
[github.com/arshisk/ai-task-infra](https://github.com/arshisk/ai-task-infra)

### Option A — Manual deployment with Kustomize

```bash
# Clone the infra repo
git clone https://github.com/arshisk/ai-task-infra.git
cd ai-task-infra

# Create the namespace first (if not using ArgoCD)
kubectl apply -f base/namespace.yaml

# Create secrets (never commit actual secret values)
kubectl create secret generic ai-task-secrets \
  --from-literal=JWT_SECRET=<your-jwt-secret> \
  --from-literal=REFRESH_SECRET=<your-refresh-secret> \
  -n ai-task-platform

# Deploy everything from the base
kubectl apply -k base/

# Watch rollout
kubectl rollout status deployment/backend -n ai-task-platform
kubectl rollout status deployment/worker  -n ai-task-platform
kubectl rollout status deployment/frontend -n ai-task-platform
```

### Option B — Deploy a specific environment overlay

```bash
# Staging
kubectl apply -k overlays/staging/

# Production
kubectl apply -k overlays/production/
```

### Check deployment status

```bash
# All pods
kubectl get pods -n ai-task-platform

# HPA status
kubectl get hpa -n ai-task-platform

# Ingress
kubectl get ingress -n ai-task-platform

# Logs
kubectl logs -l app=backend -n ai-task-platform --tail=50
kubectl logs -l app=worker  -n ai-task-platform --tail=50
```

### Update an image

```bash
# Bump the worker image tag in the overlay and re-apply
kustomize edit set image arshiyask/ai-task-worker=arshiyask/ai-task-worker:1.3.0
kubectl apply -k overlays/production/
```

---

## CI/CD Pipeline

The CI/CD pipeline is defined in `.github/workflows/` and runs on every push to `main`.

### Pipeline Stages

```
Push to main
     │
     ▼
┌─────────────┐
│   Lint &    │  ESLint (frontend/backend), ruff (worker)
│   Test      │  Unit tests + integration tests
└─────────────┘
     │  pass
     ▼
┌─────────────┐
│   Build &   │  docker build for backend, frontend, worker
│   Push      │  docker push to Docker Hub with SHA + semver tags
└─────────────┘
     │  success
     ▼
┌─────────────┐
│   Update    │  kustomize edit set image … in ai-task-infra repo
│   Infra     │  open Pull Request against overlays/staging
└─────────────┘
     │  PR merged (human approval for production)
     ▼
┌─────────────┐
│   Argo CD   │  detects git change, syncs cluster automatically
│   Sync      │
└─────────────┘
```

### Workflow File Highlights

```yaml
# .github/workflows/ci.yml (simplified)
on:
  push:
    branches: [main]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Test backend
        run: cd backend && npm ci && npm test
      - name: Test worker
        run: cd worker && pip install -r requirements.txt && pytest

  build-push:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: docker/login-action@v3
        with:
          username: ${{ secrets.DOCKERHUB_USERNAME }}
          password: ${{ secrets.DOCKERHUB_TOKEN }}
      - name: Build and push backend
        uses: docker/build-push-action@v5
        with:
          context: ./backend
          push: true
          tags: |
            arshiyask/ai-task-backend:${{ github.sha }}
            arshiyask/ai-task-backend:latest
      # Repeat for frontend and worker…

  update-infra:
    needs: build-push
    steps:
      - name: Bump image tags in infra repo
        run: |
          cd ai-task-infra
          kustomize edit set image \
            arshiyask/ai-task-backend=arshiyask/ai-task-backend:${{ github.sha }}
          git commit -am "ci: bump backend to ${{ github.sha }}"
          gh pr create --title "Deploy ${{ github.sha }}" --base main
```

### Image Tagging Strategy

| Tag format | When used | Example |
|-----------|-----------|---------|
| `:<git-sha>` | Every merge to `main` | `:abc1234` |
| `:staging` | Deployed to staging overlay | `:staging` |
| `:<semver>` | Tagged releases for production | `:1.2.0` |
| `:latest` | Development / Docker Compose only | `:latest` |

**Production images are always pinned to a semver tag** — never `:latest` — to guarantee reproducible deployments.

---

## GitOps with Argo CD

This project follows a **GitOps** model: the cluster state is fully described in the infra repository, and Argo CD continuously reconciles the cluster against it.

### How It Works

```
Developer merges PR to ai-task-infra
            │
            ▼
     Git is the source of truth
            │
            ▼
  Argo CD polls repo every 3 min
  (or webhook-triggered immediately)
            │
            ▼
  Argo CD diffs cluster state vs desired state
            │
     ┌──────┴──────┐
     │ drift found │
     └──────┬──────┘
            │
            ▼
  Argo CD applies manifests (kubectl apply -k)
            │
            ▼
  Cluster matches git — sync status: Synced ✓
```

### Argo CD Application Definition

The ArgoCD Application resource (`argocd/application.yaml`) configures:

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: ai-task-platform
  namespace: argocd
  finalizers:
    - resources-finalizer.argocd.argoproj.io
spec:
  project: default
  source:
    repoURL: https://github.com/arshisk/ai-task-infra
    targetRevision: HEAD
    path: base
  destination:
    server: https://kubernetes.default.svc
    namespace: ai-task-platform
  syncPolicy:
    automated:
      prune: true       # delete resources removed from git
      selfHeal: true    # revert manual kubectl changes
      allowEmpty: false
    syncOptions:
      - CreateNamespace=true
      - PrunePropagationPolicy=foreground
      - PruneLast=true
    retry:
      limit: 5
      backoff:
        duration: 5s
        factor: 2
        maxDuration: 3m
```

### Key GitOps Properties

| Property | Value | Effect |
|----------|-------|--------|
| `automated.prune` | `true` | Resources deleted from git are removed from the cluster |
| `automated.selfHeal` | `true` | Manual `kubectl` changes are reverted within the next sync |
| `CreateNamespace` | `true` | Argo CD creates the namespace if it doesn't exist |
| `retry.limit` | `5` | Transient API errors are retried with exponential backoff |

### Installing Argo CD and Registering the Application

```bash
# Install Argo CD into your cluster
kubectl create namespace argocd
kubectl apply -n argocd \
  -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml

# Wait for Argo CD to be ready
kubectl wait --for=condition=available deployment/argocd-server \
  -n argocd --timeout=120s

# Register the application
kubectl apply -f https://raw.githubusercontent.com/arshisk/ai-task-infra/main/argocd/application.yaml

# Open the Argo CD UI
kubectl port-forward svc/argocd-server -n argocd 8080:443
# Visit https://localhost:8080
# Default user: admin
# Password: kubectl get secret argocd-initial-admin-secret -n argocd -o jsonpath='{.data.password}' | base64 -d
```

---

## Environment Variables Reference

### Backend

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `JWT_SECRET` | Yes | — | Secret key for signing access tokens |
| `REFRESH_SECRET` | Yes | — | Secret key for signing refresh tokens |
| `MONGO_URI` | Yes | — | Full MongoDB connection string |
| `REDIS_URL` | Yes | — | Redis connection string (`redis://host:port`) |
| `PORT` | No | `4000` | HTTP port the server listens on |
| `NODE_ENV` | No | `development` | `development` / `staging` / `production` |
| `CORS_ORIGIN` | No | `*` | Allowed CORS origin(s) |

### Frontend

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NEXT_PUBLIC_API_URL` | Yes | — | Full URL of the Backend API (`https://…/api`) |

### Worker

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `MONGO_URI` | Yes | — | Full MongoDB connection string |
| `REDIS_URL` | Yes | — | Redis connection string |

### Kubernetes ConfigMap (`ai-task-config`)

| Key | Value (base) | Notes |
|-----|-------------|-------|
| `MONGO_URI` | `mongodb://mongo:27017/ai-task-platform` | Overridden per environment overlay |
| `REDIS_URL` | `redis://redis:6379` | Overridden per environment overlay |
| `NODE_ENV` | `production` | |
| `PORT` | `4000` | |
| `NEXT_PUBLIC_API_URL` | `http://backend:4000` | Overridden to public domain in overlays |

> **Security note**: `JWT_SECRET` and `REFRESH_SECRET` are stored in a Kubernetes `Secret` (`ai-task-secrets`) and are never committed to git or placed in a ConfigMap.

---

## API Endpoints Reference

Base URL (local): `http://localhost:4000`  
Base URL (production): `https://<your-domain>/api`

### Authentication

#### Register

```
POST /api/auth/register
Content-Type: application/json

{
  "name": "Alice",
  "email": "alice@example.com",
  "password": "S3cur3P@ssw0rd"
}
```

**Response `201 Created`:**
```json
{
  "accessToken": "<jwt>",
  "user": { "id": "…", "name": "Alice", "email": "alice@example.com" }
}
```
Sets an `HttpOnly` cookie containing the refresh token.

---

#### Login

```
POST /api/auth/login
Content-Type: application/json

{
  "email": "alice@example.com",
  "password": "S3cur3P@ssw0rd"
}
```

**Response `200 OK`:**
```json
{
  "accessToken": "<jwt>",
  "user": { "id": "…", "name": "Alice", "email": "alice@example.com" }
}
```

---

#### Refresh Token

```
POST /api/auth/refresh
Cookie: refreshToken=<httponly-cookie>
```

**Response `200 OK`:**
```json
{ "accessToken": "<new-jwt>" }
```

---

### Tasks

All task endpoints require:
```
Authorization: Bearer <accessToken>
```

---

#### Create Task

```
POST /api/tasks
Content-Type: application/json

{
  "title": "Shout my message",
  "inputText": "hello world",
  "operation": "uppercase"
}
```

`operation` must be one of: `uppercase` | `lowercase` | `reverse` | `word_count`

**Response `201 Created`:**
```json
{
  "_id": "664abc…",
  "userId": "663xyz…",
  "title": "Shout my message",
  "inputText": "hello world",
  "operation": "uppercase",
  "status": "pending",
  "result": null,
  "logs": ["Task created at 2026-03-14T10:00:00Z"],
  "createdAt": "2026-03-14T10:00:00Z",
  "updatedAt": "2026-03-14T10:00:00Z"
}
```

---

#### List Tasks

```
GET /api/tasks
GET /api/tasks?status=pending
GET /api/tasks?status=success
```

**Response `200 OK`:**
```json
[
  { "_id": "…", "title": "…", "status": "success", "result": "HELLO WORLD", … },
  { "_id": "…", "title": "…", "status": "pending", "result": null, … }
]
```

---

#### Get Single Task

```
GET /api/tasks/:id
```

**Response `200 OK`:**
```json
{
  "_id": "664abc…",
  "status": "success",
  "result": "HELLO WORLD",
  "logs": [
    "Task created at 2026-03-14T10:00:00Z",
    "Worker picked up task at 2026-03-14T10:00:01Z",
    "Task completed at 2026-03-14T10:00:01Z"
  ]
}
```

---

#### Delete Task

```
DELETE /api/tasks/:id
```

**Response `204 No Content`**

---

#### Health Check

```
GET /health
```

**Response `200 OK`:**
```json
{ "status": "ok", "timestamp": "2026-03-14T10:00:00Z" }
```

---

### Error Responses

| Status | When |
|--------|------|
| `400 Bad Request` | Invalid request body (Zod validation failure) |
| `401 Unauthorized` | Missing or invalid / expired JWT |
| `403 Forbidden` | Valid JWT but accessing another user's resource |
| `404 Not Found` | Task ID does not exist |
| `429 Too Many Requests` | Rate limit exceeded |
| `500 Internal Server Error` | Unexpected server error (see logs) |
| `503 Service Unavailable` | Redis unreachable during task enqueue |

---

## Infrastructure Repository

All Kubernetes manifests, Kustomize overlays, and Argo CD configuration are maintained in the dedicated infrastructure repository:

**[github.com/arshisk/ai-task-infra](https://github.com/arshisk/ai-task-infra)**

```
ai-task-infra/
├── base/           # Kustomize base — shared across all environments
├── overlays/
│   ├── staging/    # Staging-specific patches and image tags
│   └── production/ # Production-specific patches, pinned semver images
└── argocd/
    └── application.yaml   # Argo CD Application CRD
```

For a detailed explanation of the Kustomize overlay strategy, HPA configuration, and deployment architecture, see [ARCHITECTURE.md](ARCHITECTURE.md).

---

## Further Reading

- [ARCHITECTURE.md](ARCHITECTURE.md) — Deep-dive into every architectural decision
- [Kustomize docs](https://kubectl.docs.kubernetes.io/references/kustomize/)
- [Argo CD docs](https://argo-cd.readthedocs.io/)
- [Kubernetes HPA docs](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/)
