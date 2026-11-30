COMPOSE ?= docker compose
SERVICE ?=

.PHONY: help env up down clean build logs ps seed smoke resilience restart dockerfiles \
        cluster-up cluster-down root-app kind-load seal-secrets seed-k8s smoke-k8s charts \
        load-k8s dashboards grafana prometheus alertmanager jaeger \
        netpol-test ha-test trust-ca \
        seed-load load-100 load-250 load-350 load-500 load-500-chaos chaos

help:
	@echo "make up        build + start everything (creates .env from .env.example if missing)"
	@echo "make down      stop containers (keep data)"
	@echo "make clean     stop containers and delete volumes"
	@echo "make build     build all images"
	@echo "make logs      follow logs (SERVICE=auth-service to filter)"
	@echo "make ps        container status"
	@echo "make seed      create demo users/course/questions/exam (needs Node >= 20 on the host)"
	@echo "make smoke     run the end-to-end flow through the gateway (exit != 0 on failure)"
	@echo "make resilience  kill exam-session + answer-submission mid-exam, verify nothing is lost (needs seed)"
	@echo "make restart SERVICE=x   restart one service"
	@echo ""
	@echo "Kubernetes (Phase 2):"
	@echo "make cluster-up    Kind cluster + ingress-nginx + ArgoCD (prints the ArgoCD password)"
	@echo "make root-app      the only manual step: kubectl apply -f argocd/root-app.yaml"
	@echo "make kind-load     build images locally and load them into Kind (offline dev)"
	@echo "make seal-secrets  regenerate argocd/secrets/*.yaml (SealedSecrets)"
	@echo "make seed-k8s      demo data through https://exam.local"
	@echo "make smoke-k8s     smoke test through https://exam.local"
	@echo "make cluster-down  delete the Kind cluster"
	@echo ""
	@echo "Observability (Phase 3, docs/observability.md):"
	@echo "make load-k8s      HPA load test (300 exam attempts; SAVES_PER_SEC=..., SUBMIT=true)"
	@echo "make dashboards    regenerate the Grafana dashboard JSON (scripts/gen-dashboards.py)"
	@echo "make grafana | prometheus | alertmanager | jaeger   port-forward that UI (3000 | 9090 | 9093 | 16686)"
	@echo ""
	@echo "HA and security (Phase 4, docs/high-availability.md, docs/security.md):"
	@echo "make trust-ca      export the cluster's local CA and trust it in the browser (https://exam.local)"
	@echo "make netpol-test   prove the NetworkPolicies (blocked + allowed calls)"
	@echo "make ha-test T=pod-kill|rollout|drain|spread   HA demonstrations"
	@echo ""
	@echo "Load and capacity (Phase 5, docs/capacity-plan.md, docs/demo.md):"
	@echo "make seed-load        500 load-test students + LOAD500 course + exam, window opening now (OPEN_AT=+10m ...)"
	@echo "make load-100|load-250|load-350|load-500   in-cluster k6 exam journey → load-tests/results/"
	@echo "make load-500-chaos   500 VUs while scripts/chaos.sh deletes pods and restarts Redis"

env:
	@test -f .env || (cp .env.example .env && echo "created .env from .env.example")

up: env
	$(COMPOSE) up -d --build --wait --wait-timeout 600
	@echo "Frontend: http://localhost:$${FRONTEND_PORT:-5173}"
	@echo "Gateway:  http://localhost:$${GATEWAY_PORT:-8080}"
	@echo "Jaeger:   http://localhost:$${JAEGER_UI_PORT:-16686}"
	@echo "RabbitMQ: http://localhost:$${RABBITMQ_UI_PORT:-15672}"

down:
	$(COMPOSE) down

clean:
	$(COMPOSE) down -v --remove-orphans

build: env
	$(COMPOSE) build

logs:
	$(COMPOSE) logs -f --tail=100 $(SERVICE)

ps:
	$(COMPOSE) ps

restart:
	$(COMPOSE) restart $(SERVICE)

seed:
	node scripts/seed.mjs

smoke:
	node scripts/smoke.mjs

resilience:
	node scripts/resilience.mjs

dockerfiles:
	./scripts/gen-dockerfiles.sh

# ---------------------------------------------------------------- Kubernetes (Phase 2)
cluster-up:
	./scripts/cluster-up.sh

cluster-down:
	./scripts/cluster-down.sh

root-app:
	kubectl apply -f argocd/root-app.yaml

kind-load:
	SERVICES="$(SERVICES)" TAG="$(TAG)" ./scripts/kind-load.sh

seal-secrets:
	./scripts/seal-secrets.sh

seed-k8s:
	./scripts/seed-k8s.sh

smoke-k8s:
	./scripts/smoke-k8s.sh

charts:
	for c in charts/services/*/ charts/frontend/ charts/exam-platform/; do [ -f $$c/Chart.yaml ] && helm dependency update $$c >/dev/null; done; helm lint charts/services/* charts/frontend charts/exam-platform

load-k8s:
	./scripts/load-k8s.sh

dashboards:
	python3 scripts/gen-dashboards.py

grafana:
	@echo "http://localhost:3000  (user admin, password: kubectl -n monitoring get secret grafana-admin -o jsonpath='{.data.admin-password}' | base64 -d)"
	kubectl -n monitoring port-forward svc/kps-grafana 3000:80

prometheus:
	kubectl -n monitoring port-forward svc/kps-prometheus 9090:9090

alertmanager:
	kubectl -n monitoring port-forward svc/kps-alertmanager 9093:9093

jaeger:
	kubectl -n monitoring port-forward svc/jaeger 16686:16686

trust-ca:
	./scripts/trust-local-ca.sh

netpol-test:
	./scripts/netpol-test.sh

ha-test:
	./scripts/ha-test.sh $(or $(T),spread)


seed-load:
	bash -c 'source scripts/lib/k8s-env.sh && node scripts/seed-load.js --open-at $(or $(OPEN_AT),now) --window $(or $(WINDOW),30) --duration $(or $(DURATION),8)'

load-100:
	./scripts/k6-run.sh 100

load-250:
	./scripts/k6-run.sh 250

load-350:
	./scripts/k6-run.sh 350

load-500:
	./scripts/k6-run.sh 500

load-500-chaos:
	CHAOS=1 ./scripts/k6-run.sh 500

chaos:
	./scripts/chaos.sh
