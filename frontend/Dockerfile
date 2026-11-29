# syntax=docker/dockerfile:1
# Build context = repository root:  docker build -f frontend/Dockerfile .
FROM node:20-alpine AS manifests
WORKDIR /src
COPY . .
RUN find . -type f ! -name package.json ! -name package-lock.json -delete && find . -type d -empty -delete

FROM node:20-alpine AS build
WORKDIR /app
COPY --from=manifests /src ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --no-audit --no-fund --prefer-offline --workspace frontend --include=dev
COPY frontend ./frontend
RUN npm run build --workspace frontend

# Runs as non-root (uid 101) on port 8080; temp/pid files go to /tmp (an emptyDir on Kubernetes).
FROM nginxinc/nginx-unprivileged:1.27-alpine
ENV API_GATEWAY_URL=http://api-gateway:3000
COPY frontend/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 8080
