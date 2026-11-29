COMPOSE ?= docker compose
SERVICE ?=

.PHONY: help env up down clean build logs ps seed smoke resilience restart dockerfiles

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
