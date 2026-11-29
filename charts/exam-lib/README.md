# exam-lib (library chart)

Every service chart is just `values.yaml` + one line: `{{ include "exam-lib.all" . }}`.

| Value | Default | Notes |
|---|---|---|
| `image.repository` / `image.tag` / `image.pullPolicy` | – / – / `IfNotPresent` | CI bumps `image.tag` |
| `replicaCount` | 1 | |
| `port` | 3000 | container + Service port |
| `env` | {} | merged over the common env (URLs of all services, logging, tracing flags) → ConfigMap |
| `secret.enabled` / `secret.name` | true / `<chart>-secret` | Secret created by a SealedSecret (`argocd/secrets/`) → `envFrom` |
| `secretRevision` | "1" | bump to roll pods after changing a sealed secret |
| `resources` | req 50m/128Mi, lim 250m/256Mi | |
| `probes.*` | `/healthz` liveness+startup, `/readyz` readiness | |
| `ingress.enabled` / `ingress.host` / `ingress.paths` | false / exam.local / [] | gateway (`/api`) and frontend (`/`) only |
| `hpa.enabled` | false | Phase 3 (custom metrics) |
| `serviceMonitor.enabled` | false | Phase 3 (Prometheus Operator CRD) |
| `pdb.enabled` | false | Phase 4 (HA) |
| `antiAffinity` | soft | spread replicas across nodes |
| `podSecurity.runAsUser` | 1000 | node image user; read-only root FS, all capabilities dropped |
| `extraVolumes` / `extraVolumeMounts` | [] | writable paths for images that need them (frontend nginx) |
