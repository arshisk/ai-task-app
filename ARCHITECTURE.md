# Architecture — AI Task Processing Platform

> A deep-dive into every architectural decision: how components interact,
> how the system scales, how failures are tolerated, and how it is deployed.

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Worker Scaling Strategy](#2-worker-scaling-strategy)
3. [High Volume Handling — 100 k Tasks / Day](#3-high-volume-handling--100-k-tasks--day)
4. [Database Indexing Strategy](#4-database-indexing-strategy)
5. [Redis Failure Handling](#5-redis-failure-handling)
6. [Staging vs Production Environments](#6-staging-vs-production-environments)
7. [Security Considerations](#7-security-considerations)

---

## 1. System Overview

### Component Diagram

```
┌─────────────────────────────────────────────────────────────────────┐
│                        Kubernetes Cluster                           │
│                     Namespace: ai-task-platform                     │
│                                                                     │
│   ┌────────────┐     nginx Ingress     ┌──────────────────────┐    │
│   │            │◄─── path: /  ────────►│   Frontend           │    │
│   │  INTERNET  │                       │   Next.js 14         │    │
│   │            │◄─── path: /api ──────►│                      │    │
│   └────────────┘                       └──────────────────────┘    │
│                                                  │ REST             │
│                                                  ▼                  │
│                                       ┌──────────────────────┐     │
│                                       │   Backend            │     │
│                                       │   Express + TS       │     │
│                                       │   replicas: 2        │     │
│                                       └──────────────────────┘     │
│                                          │              │           │
│                              writes ─────┘              └── enqueue │
│                                          ▼              ▼           │
│                                   ┌──────────┐   ┌──────────┐      │
│                                   │ MongoDB  │   │  Redis   │      │
│                                   │ mongo:7.0│   │  7.2-    │      │
│                                   │ 1Gi PVC  │   │  alpine  │      │
│                                   └──────────┘   └──────────┘      │
│                                          ▲              │           │
│                              updates ────┘              │ blpop     │
│                                                         ▼           │
│                                       ┌──────────────────────┐     │
│                                       │   Worker             │     │
│                                       │   Python 3.11        │     │
│                                       │   replicas: 2–5 HPA  │     │
│                                       └──────────────────────┘     │
└─────────────────────────────────────────────────────────────────────┘
```

### Component Responsibilities

| Component | Language / Runtime | Role |
|-----------|-------------------|------|
| **Frontend** | Next.js 14 + TypeScript | SPA rendered on Next.js; communicates exclusively with the Backend via Axios. Stores the access token in memory and the refresh token in an `HttpOnly` cookie. |
| **Backend** | Node.js 22 + Express + TypeScript | REST API server. Handles authentication (JWT), task CRUD operations, input validation (Zod), and task enqueuing. Runs 2 replicas for high availability. |
| **Worker** | Python 3.11 | Consumes jobs from the Redis queue via blocking pop (`BLPOP`). Executes text transformations and writes results back to MongoDB. Horizontally auto-scales via HPA. |
| **MongoDB** | mongo:7.0 | Primary persistent data store. Holds `users` and `tasks` collections. Backed by a 1 Gi `PersistentVolumeClaim`. |
| **Redis** | redis:7.2-alpine | In-memory message queue (`task-queue` list). The Backend pushes jobs with `LPUSH`; Workers consume with `BLPOP`. Also serves as a future caching layer. |
| **NGINX Ingress** | ingress-nginx | Single entry point for all external traffic. Routes `/api/*` to the Backend service and `/*` to the Frontend service. |

### Request Flow

```
1. Authentication
   Browser  ──POST /api/auth/login──►  Backend
                                           │ verify credentials (bcrypt)
                                           │ issue accessToken (15 min JWT)
                                           │ set refreshToken cookie (7 d JWT, HttpOnly)
   Browser  ◄──{ accessToken, user }──────┘

2. Task Creation
   Browser  ──POST /api/tasks (Bearer token)──►  Backend
                                                     │ validate JWT
                                                     │ persist Task (status: pending)
                                                     │ LPUSH task-queue { taskId, operation, inputText }
   Browser  ◄──{ task object }────────────────────┘

3. Async Processing
   Worker   ◄──BLPOP task-queue──  Redis
       │ update Task (status: running)
       │ execute operation (uppercase / lowercase / reverse / word_count)
       │ update Task (status: success | failed, result, logs)
       └──► MongoDB

4. Polling / Fetch result
   Browser  ──GET /api/tasks/:id (Bearer token)──►  Backend ──► MongoDB
   Browser  ◄──{ task with status: success, result }────────────────────
```

---

## 2. Worker Scaling Strategy

### Horizontal Pod Autoscaler Configuration

The Worker deployment is backed by an HPA (`worker-hpa`) using the `autoscaling/v2` API:

```yaml
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: worker
  minReplicas: 2
  maxReplicas: 5
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70
```

### Scaling Mechanics

```
Queue depth grows
       │
       ▼
Workers consume more aggressively
       │
       ▼
CPU utilization rises above 70%
       │
       ▼
HPA controller queries metrics-server every 15 s
       │
       ├─ CPU avg > 70%  ──► scale-out (add 1 pod, up to max 5)
       └─ CPU avg < 70%  ──► scale-in  (remove 1 pod, down to min 2)
```

**Why CPU as the scaling metric?**
Each text-processing operation (uppercase, reverse, word-count) is CPU-bound. When the Redis queue fills up, all Worker pods run at full utilization simultaneously. CPU average utilization is therefore a direct proxy for queue backpressure.

**Why min = 2?**
Two replicas guarantee availability even if one pod is evicted or rescheduled during a node drain. A single replica would create a processing gap during rolling updates.

**Why max = 5?**
At the current task complexity (string transformations), 5 Workers each processing ~1 task/second sustains a throughput of ~432 000 tasks/day — well above the 100 k/day target while keeping resource costs bounded.

### Resource Budget per Worker Pod

| Resource | Request | Limit |
|----------|---------|-------|
| CPU | 250 m | 500 m |
| Memory | 256 Mi | 512 Mi |

At `averageUtilization: 70`, HPA adds a new pod when the average CPU across all existing pods exceeds `0.70 × 500 m = 350 m`. The 30 % headroom prevents oscillation (thrashing) where pods are continuously added and removed.

### Scale-Down Stability

Kubernetes applies a default 5-minute stabilisation window before scaling in, preventing rapid de-provisioning immediately after a burst. This keeps the cluster ready for the next wave of jobs.

---

## 3. High Volume Handling — 100 k Tasks / Day

100 000 tasks/day ≈ **1.16 tasks/second** average, with realistic peaks of 5–10×
(~6–12 tasks/second during business hours).

### Throughput Budget

| Layer | Capacity |
|-------|----------|
| Redis `LPUSH` | > 100 000 ops/s (single-threaded, in-memory) |
| Backend (2 replicas, 500 m CPU each) | ~200–400 req/s |
| MongoDB writes (1 replica, compound indexes) | ~10 000 writes/s |
| Worker (2–5 pods) | 2–5 tasks/s sustained; bursts absorbed by queue |

### Queue as a Buffer

Redis acts as a durable buffer between the synchronous HTTP layer and the asynchronous processing layer. If the Worker temporarily falls behind:

```
Backend enqueues at 10 tasks/s  ─────► Redis list grows
Worker processes at  5 tasks/s  ◄─────
                                       Queue depth → HPA triggers scale-out
                                       Workers: 2 → 3 → 4 → 5
                                       Combined throughput: 5–7 tasks/s
                                       Queue depth stabilises
```

At 100 k tasks/day with 5 workers, average queue length stays below 100 items, giving end-to-end latency of < 30 seconds per task under normal load.

### MongoDB Write Path Optimisation

- Tasks are created with `status: pending` synchronously in the Backend, then immediately enqueued.
- Worker updates are write-heavy (`status`, `result`, `logs`) against the `_id` index — single-document updates are O(log n) and do not require a collection scan.
- The `userId + status` compound index accelerates the common dashboard query (`GET /api/tasks?status=pending`) without a full collection scan.

### Rate Limiting

The Backend applies per-IP rate limiting (via `express-rate-limit`) to prevent a single client from exhausting the queue with burst writes. This protects both Redis and MongoDB from intentional or accidental overload.

### Horizontal Scaling (Future)

For 1 M+ tasks/day the following additions would be made:
- **Multiple Backend replicas** behind the existing Ingress (HPA on Backend).
- **Redis Cluster** or **Redis Streams** with consumer groups for partitioned delivery to Worker pods.
- **MongoDB Replica Set or Atlas** for read scaling and automatic failover.

---

## 4. Database Indexing Strategy

All indexes are defined on the `tasks` collection in [backend/src/models/Task.ts](backend/src/models/Task.ts).

### Index Definitions

```typescript
TaskSchema.index({ userId: 1, status: 1 });   // Compound — query filter
TaskSchema.index({ status: 1, createdAt: -1 }); // Compound — admin dashboard
TaskSchema.index({ createdAt: -1 });            // Single field — TTL / sorting
```

The `users` collection has a unique index on `email` (declared via `unique: true` in the schema), enforced at the MongoDB B-tree level.

### Index Rationale

#### `{ userId: 1, status: 1 }` — Primary User Dashboard Index

```
Query:  db.tasks.find({ userId: <id>, status: "pending" })
        .sort({ createdAt: -1 })
```

This is the most frequent read operation — every page load of the user's dashboard executes it. Without this index MongoDB would perform a full collection scan for every request.

- **Prefix rule**: `userId` is placed first because it has the highest cardinality relative to the query shape (each user sees only their own tasks). Status is appended to allow the query plan to use a single index for both the filter and a covered query.
- At 100 k tasks/day with 1 000 concurrent users, each user's tasks represent < 0.1 % of the collection. The index reduces evaluated documents from O(N) to O(user task count).

#### `{ status: 1, createdAt: -1 }` — Admin / Worker Monitoring Index

```
Query:  db.tasks.find({ status: "running" }).sort({ createdAt: -1 })
```

Used for operations dashboards and worker health-checks to identify tasks stuck in `running` state longer than expected. Without this index, any status-based aggregate query requires a full scan.

#### `{ createdAt: -1 }` — Timeline / Pagination Index

```
Query:  db.tasks.find({}).sort({ createdAt: -1 }).limit(50)
```

Supports chronological pagination across all tasks (admin view) and is also leveraged internally when MongoDB optimises compound index look-ups that include `createdAt` in the sort stage.

#### `{ email: 1 }` — Unique User Lookup (on `users` collection)

```
Query:  db.users.findOne({ email: "user@example.com" })
```

Triggered on every login. A unique B-tree index means the lookup is O(log n) and guarantees no duplicate accounts at the database level, independent of application-layer validation.

### Index Size Estimates at Scale

At 100 k tasks/day × 365 days = 36.5 M documents:

| Index | Approximate Size |
|-------|-----------------|
| `_id` (default) | ~900 MB |
| `userId + status` | ~600 MB |
| `status + createdAt` | ~600 MB |
| `createdAt` | ~300 MB |

Total index overhead: ~2.4 GB — manageable on a 20 Gi volume with standard Atlas M10 or equivalent.

---

## 5. Redis Failure Handling

### Failure Scenarios and System Behaviour

#### Scenario A — Redis becomes temporarily unreachable

**Backend behaviour (Node.js / ioredis)**

The Backend uses `ioredis` with a built-in reconnection strategy:

```typescript
// backend/src/services/queue.ts
retryStrategy: (times) => Math.min(times * 500, 5000)
```

- Reconnect attempts grow linearly (500 ms, 1 s, 1.5 s … up to 5 s).
- `LPUSH` calls during the outage throw a connection error.
- The task is already persisted to MongoDB with `status: pending` **before** the enqueue attempt.
- The HTTP response returns a `503 Service Unavailable` to the client with an appropriate error message from the global error handler.
- **No data is lost** — the task record exists in MongoDB and can be re-queued by a recovery job.

**Worker behaviour (Python / redis-py)**

```python
# worker/main.py
wait_time = min(wait_time * 2, 30)
time.sleep(wait_time)
```

- The Worker retries with exponential backoff, capping at 30 s.
- During the outage, it simply waits — no partial processing, no data corruption.
- Once Redis recovers, the Worker resumes consuming from the `task-queue` list exactly where it left off (Redis lists are persistent in the AOF/RDB snapshot).

#### Scenario B — Redis restarts and loses its in-memory state

By default the Kubernetes Redis deployment uses `redis:7.2-alpine` without explicit persistence configuration. After a pod restart:

1. Any jobs outstanding **in the Redis list** are lost.
2. Tasks in MongoDB remain with `status: pending`.
3. A **recovery mechanism** (recommended future addition): a periodic CronJob queries MongoDB for tasks with `status: pending` that are older than N minutes and re-pushes them to the Redis queue.

#### Scenario C — Redis OOMKilled (memory limit exceeded)

Redis is limited to 256 Mi. If usage exceeds this the pod is OOMKilled and restarted by Kubernetes. Recovery follows Scenario B.

**Mitigation**: Set `maxmemory` and `maxmemory-policy allkeys-lru` in Redis configuration to evict cached data before reaching the limit. Queue entries should never be evicted — use `volatile-lru` if the database also stores cached items with TTLs.

### Resilience Summary

| Failure Type | Data Loss? | Auto Recovery? | Action Required |
|-------------|-----------|---------------|-----------------|
| Transient Redis disconnect | No (task in Mongo) | Yes (ioredis retry) | None |
| Redis pod restart (no persistence) | In-flight queue jobs only | Partial (Worker reconnects) | Re-queue pending Mongo tasks |
| Redis OOMKilled | In-flight queue jobs only | Yes (pod restart) | Configure `maxmemory-policy` |
| Redis node failure (future HA) | No (Redis Sentinel / Cluster) | Yes | Provision Redis HA |

---

## 6. Staging vs Production Environments

The infrastructure repository ([github.com/arshisk/ai-task-infra](https://github.com/arshisk/ai-task-infra)) uses **Kustomize** to manage environment-specific configuration on top of a shared base.

### Repository Layout

```
ai-task-infra/
├── base/                        # Shared, environment-agnostic manifests
│   ├── namespace.yaml
│   ├── configmap.yaml
│   ├── ingress.yaml
│   ├── backend/
│   │   ├── deployment.yaml      # replicas: 2, image: …:latest
│   │   └── service.yaml
│   ├── frontend/
│   │   ├── deployment.yaml
│   │   └── service.yaml
│   ├── worker/
│   │   ├── deployment.yaml      # replicas: 2
│   │   └── hpa.yaml             # min: 2, max: 5
│   ├── mongo/
│   │   └── deployment.yaml      # 1Gi PVC
│   └── redis/
│       └── deployment.yaml
├── overlays/
│   ├── staging/
│   │   ├── kustomization.yaml   # patches base for staging
│   │   └── patch-replicas.yaml  # fewer replicas, cheaper resources
│   └── production/
│       ├── kustomization.yaml   # patches base for production
│       └── patch-replicas.yaml  # full replicas, larger PVC
└── argocd/
    └── application.yaml         # ArgoCD Application definition
```

### Staging Overlay (`overlays/staging/kustomization.yaml`)

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization

namespace: ai-task-staging

bases:
  - ../../base

patches:
  - path: patch-replicas.yaml

images:
  - name: arshiyask/ai-task-backend
    newTag: staging
  - name: arshiyask/ai-task-worker
    newTag: staging
  - name: arshiyask/ai-task-frontend
    newTag: staging

configMapGenerator:
  - name: ai-task-config
    behavior: merge
    literals:
      - NODE_ENV=staging
      - NEXT_PUBLIC_API_URL=https://staging.ai-task.example.com/api
```

`overlays/staging/patch-replicas.yaml`:

```yaml
# Scale down for cost savings
- op: replace
  path: /spec/replicas
  value: 1
  target:
    kind: Deployment
    name: backend

- op: replace
  path: /spec/minReplicas
  value: 1
  target:
    kind: HorizontalPodAutoscaler
    name: worker-hpa
```

### Production Overlay (`overlays/production/kustomization.yaml`)

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization

namespace: ai-task-production

bases:
  - ../../base

images:
  - name: arshiyask/ai-task-backend
    newTag: "1.2.0"          # pinned semver tag, never :latest in prod
  - name: arshiyask/ai-task-worker
    newTag: "1.2.0"
  - name: arshiyask/ai-task-frontend
    newTag: "1.2.0"

patches:
  - path: patch-resources.yaml   # larger PVC, higher resource limits

configMapGenerator:
  - name: ai-task-config
    behavior: merge
    literals:
      - NODE_ENV=production
      - NEXT_PUBLIC_API_URL=https://ai-task.example.com/api
```

### Key Differences

| Concern | Staging | Production |
|---------|---------|-----------|
| Namespace | `ai-task-staging` | `ai-task-production` |
| Image tags | `:staging` (latest build) | `:1.x.x` (pinned semantic version) |
| Backend replicas | 1 | 2 |
| Worker min replicas | 1 | 2 |
| Worker max replicas | 2 | 5 |
| MongoDB PVC size | 1 Gi | 20 Gi |
| `NODE_ENV` | `staging` | `production` |
| ArgoCD auto-sync | manual (gated by PR) | automated with `selfHeal: true` |

### ArgoCD Multi-Environment Setup

Two ArgoCD `Application` resources point to the respective overlays:

```yaml
# argocd/application-staging.yaml
spec:
  source:
    path: overlays/staging
  syncPolicy:
    automated: null    # manual promotion only

# argocd/application-production.yaml
spec:
  source:
    path: overlays/production
  syncPolicy:
    automated:
      prune: true
      selfHeal: true
```

This guarantees that the staging environment is only updated on explicit human approval, while production drifts are automatically reconciled.

---

## 7. Security Considerations

### Authentication & Authorisation

| Control | Implementation | Rationale |
|---------|---------------|-----------|
| Password storage | `bcrypt` with default salt rounds (10) | Resistant to rainbow-table and brute-force attacks; industry standard |
| Access tokens | 15-minute JWT signed with `JWT_SECRET` | Short expiry limits the blast radius of a stolen token |
| Refresh tokens | 7-day JWT stored in `HttpOnly; Secure; SameSite=Strict` cookie | Inaccessible to JavaScript, immune to XSS token theft |
| Token rotation | `POST /api/auth/refresh` issues a new access token | Stateless refresh without server-side session storage |
| Ownership enforcement | All task endpoints verify `task.userId === req.user.userId` | Prevents horizontal privilege escalation (IDOR) |

### Transport & Network Security

- **HTTPS termination** at the NGINX Ingress (TLS certificates via cert-manager / Let's Encrypt in production).
- **CORS** configured on the Backend to allow only the known Frontend origin.
- **Helmet** sets secure HTTP response headers: `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Strict-Transport-Security`.
- Services communicate over the internal Kubernetes cluster network; MongoDB and Redis ports are **not exposed** outside the cluster (no `NodePort` or `LoadBalancer` for data services).

### Input Validation

- All API request bodies are validated with **Zod schemas** before processing.
- The `operation` field is validated against an explicit enum (`uppercase | lowercase | reverse | word_count`), preventing injection of arbitrary operations.
- Text input (`inputText`) is treated as data only — it is never executed or interpolated into shell commands, eliminating command injection risk.

### Rate Limiting

`express-rate-limit` is applied globally on the Backend to mitigate:
- Brute-force login attempts.
- Denial-of-service via task flooding.
- Queue exhaustion attacks.

### Kubernetes Pod Security

All containers run with the following security context:

```yaml
securityContext:
  runAsNonRoot: true
  runAsUser: 1000
  runAsGroup: 1000
  allowPrivilegeEscalation: false
  capabilities:
    drop:
      - ALL
```

This follows the **principle of least privilege**: containers cannot escalate to root, cannot acquire new Linux capabilities, and run as an unprivileged UID.

### Secrets Management

- Kubernetes `Secret` objects (`ai-task-secrets`) store `JWT_SECRET`, `REFRESH_SECRET`, and any future API keys.
- Secrets are referenced via `secretRef` in pod specs — never hardcoded in container images or ConfigMaps.
- `.gitignore` excludes secret files from version control (see `base/.gitignore` in the infra repo).
- **Recommended for production**: integrate with [External Secrets Operator](https://external-secrets.io/) backed by AWS Secrets Manager, Azure Key Vault, or HashiCorp Vault for rotation and audit logging.

### OWASP Top 10 Mapping

| OWASP Risk | Mitigation in This System |
|-----------|--------------------------|
| A01 Broken Access Control | Per-task ownership check; JWT required on all task routes |
| A02 Cryptographic Failures | bcrypt (passwords), JWT HS256 (tokens), TLS in transit |
| A03 Injection | Zod validation; Mongoose ODM (parameterised queries); no raw shell execution |
| A04 Insecure Design | HttpOnly cookies; short-lived access tokens; separate refresh endpoint |
| A05 Security Misconfiguration | Helm dropped, Kubernetes security contexts; Helmet HTTP headers |
| A07 Auth Failures | Rate limiting on login; strong JWT expiry policy |
| A09 Logging & Monitoring | Pino structured logging (Backend); `task.logs` audit trail; Python logging (Worker) |
