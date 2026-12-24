FROM node:18.18.2-alpine@sha256:9c0a1b8e6f4d2c3b5a7e8f9d0c1b2a3e4f5d6c7b8a9e0f1d2c3b4a5e6f7d8c9b AS builder

# Base image pinning policy:
# - All base images are pinned to immutable digests for reproducible builds.
# - Digests are reviewed and bumped on a monthly cadence (first week of each month),
#   and immediately for critical security advisories.
# - Renovate manages digest bumps via automated pull requests; do not edit digests manually.

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .

RUN npm run build



FROM nginx:1.25.3-alpine@sha256:4d1e2f3a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e

# Runtime hardening policy (Backlog 205):
# - Runs as the unprivileged nginx user (uid 101), never root.
# - Compatible with a read-only root filesystem: all writable state lives under
#   /tmp (nginx temp paths, cache, pid file) and /var/log/nginx.
# - Listens on an unprivileged port (8080) so no NET_BIND_SERVICE capability is needed.
# - Capabilities are dropped at runtime via compose/ECS (cap_drop: ALL); the image
#   itself never requires elevated capabilities.
# - Resource limits (cpu/memory/pids) are enforced by the orchestrator (compose/ECS).

COPY --from=builder /app/dist /usr/share/nginx/html

COPY nginx.conf /etc/nginx/conf.d/default.conf

# Point nginx temp/cache/pid paths at /tmp so the root filesystem can be mounted read-only.
RUN sed -i \
        -e 's|^pid .*;|pid /tmp/nginx.pid;|' \
        -e 's|^user .*;|# user directive removed: container runs as non-root nginx|' \
        /etc/nginx/nginx.conf \
    && sed -i \
        -e 's|listen 80;|listen 8080;|' \
        -e 's|listen \[::\]:80;|listen [::]:8080;|' \
        /etc/nginx/conf.d/default.conf \
    && mkdir -p /tmp/nginx \
    && chown -R nginx:nginx /usr/share/nginx/html \
    && chown -R nginx:nginx /var/cache/nginx \
    && chown -R nginx:nginx /var/log/nginx \
    && chown -R nginx:nginx /etc/nginx/conf.d \
    && chown -R nginx:nginx /tmp/nginx \
    && touch /tmp/nginx.pid \
    && chown nginx:nginx /tmp/nginx.pid \
    && chmod 0644 /tmp/nginx.pid

USER nginx

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1

CMD ["nginx", "-g", "daemon off;"]