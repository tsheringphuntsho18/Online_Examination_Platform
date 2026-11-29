# syntax=docker/dockerfile:1
# Shared service image. Build context = repository root:
#   docker build -f services/answer-submission-service/Dockerfile -t exam/answer-submission-service .
# Every service's Dockerfile is generated from scripts/service.Dockerfile.template
# (only the SERVICE default differs), so they stay identical.
ARG SERVICE=answer-submission-service

# 1) Package manifests only → the dependency layer is cached until a package.json/lockfile changes.
FROM node:20-alpine AS manifests
WORKDIR /src
COPY . .
RUN find . -type f ! -name package.json ! -name package-lock.json -delete && find . -type d -empty -delete

# 2) Production dependencies for this service + the shared library only.
FROM node:20-alpine AS deps
ARG SERVICE
WORKDIR /app
COPY --from=manifests /src ./
# The npm cache is a BuildKit cache mount shared by all 15 service builds (downloaded once, not per image).
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --omit=dev --no-audit --no-fund --prefer-offline --workspace packages/common --workspace "services/${SERVICE}" \
 && mkdir -p "services/${SERVICE}/node_modules" packages/common/node_modules

# 3) Runtime: non-root, only what is needed.
FROM node:20-alpine AS runtime
ARG SERVICE
ENV NODE_ENV=production \
    SERVICE_NAME=${SERVICE} \
    PORT=3000
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=deps --chown=node:node /app/packages/common/node_modules ./packages/common/node_modules
COPY --from=deps --chown=node:node /app/services/${SERVICE}/node_modules ./services/${SERVICE}/node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node packages/common/package.json packages/common/
COPY --chown=node:node packages/common/src packages/common/src
COPY --chown=node:node services/${SERVICE}/package.json services/${SERVICE}/
COPY --chown=node:node services/${SERVICE}/src services/${SERVICE}/src
WORKDIR /app/services/${SERVICE}
USER node
EXPOSE 3000
STOPSIGNAL SIGTERM
CMD ["node", "src/index.js"]
