COMPOSE ?= docker compose
SERVICE ?=

.PHONY: help env up down clean build logs ps seed smoke resilience restart dockerfiles \
        cluster-up cluster-down root-app kind-load seal-secrets seed-k8s smoke-k8s charts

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
	@echo "make seed-k8s      demo data through http://exam.local"
	@echo "make smoke-k8s     smoke test through http://exam.local"
	@echo "make cluster-down  delete the Kind cluster"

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
