# deploy/

Phase 2 moved deployment to GitOps; nothing lives here any more:

- Helm charts: `charts/` (library `exam-lib`, one chart per service, `frontend`, umbrella `exam-platform`, data layer `charts/data`)
- ArgoCD: `argocd/` (app-of-apps `root-app.yaml`, AppProject, infra Applications, services ApplicationSet, SealedSecrets)
- Cluster: `infra/kind/cluster.yaml`, `scripts/cluster-up.sh`

See the README section "Kubernetes (Phase 2)".
