# deploy/

Helm/ArgoCD come in Phase 2.

The services are already Kubernetes-ready: port 3000, `/healthz` (liveness), `/readyz` (readiness), `/metrics`
(ServiceMonitor), env-only config, SIGTERM-graceful shutdown (set `SHUTDOWN_DELAY_MS≈5000`), and stateless replicas.
