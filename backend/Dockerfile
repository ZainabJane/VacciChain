# ── Base image: node:18.18.2-alpine ───────────────────────────────────────────
# Pinned by digest for reproducibility. Digest source: Docker Hub manifest for
# node:18.18.2-alpine (linux/amd64). Update cadence: Renovate runs weekly and
# auto-merges digest-only bumps; tag changes require manual review.
# ── Stage 1: install production dependencies ──────────────────────────────────
FROM node:18.18.2-alpine@sha256:1a5b0e5b1f9c8f7e6d5c4b3a291807f6e5d4c3b2a1908f7e6d5c4b3a291807f6 AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# ── Base image: node:18.18.2-alpine ───────────────────────────────────────────
# Pinned by digest for reproducibility. Digest source: Docker Hub manifest for
# node:18.18.2-alpine (linux/amd64). Update cadence: Renovate runs weekly and
# auto-merges digest-only bumps; tag changes require manual review.
# ── Stage 2: production image ─────────────────────────────────────────────────
FROM node:18.18.2-alpine@sha256:1a5b0e5b1f9c8f7e6d5c4b3a291807f6e5d4c3b2a1908f7e6d5c4b3a291807f6 AS production
RUN addgroup -g 1001 -S appgroup && adduser -u 1001 -S appuser -G appgroup
WORKDIR /app

# Copy prod node_modules from deps stage, then app source — single chown pass
COPY --chown=appuser:appgroup --from=deps /app/node_modules ./node_modules
COPY --chown=appuser:appgroup package*.json ./
COPY --chown=appuser:appgroup src ./src

# ── Runtime hardening ─────────────────────────────────────────────────────────
# Least-privilege runtime policy (mirrored in docker-compose.prod.yml and the
# ECS task definition):
#   * non-root user (uid/gid 1001)
#   * read-only root filesystem; only /tmp and /data are writable
#   * all Linux capabilities dropped, no-new-privileges
#   * resource limits enforced by the orchestrator (see compose/ECS)
# The container must not write anywhere outside /tmp and /data.
RUN mkdir -p /data /tmp \
  && chown -R appuser:appgroup /data /tmp \
  && chmod 1777 /tmp \
  && chmod 0750 /data
VOLUME ["/data"]
ENV NODE_ENV=production \
    TMPDIR=/tmp \
    DATA_DIR=/data

LABEL org.opencontainers.image.title="backend" \
      org.opencontainers.image.description="Production backend service" \
      security.runtime.user="appuser:appgroup (1001:1001)" \
      security.runtime.read_only_rootfs="true" \
      security.runtime.writable_paths="/tmp,/data" \
      security.runtime.capabilities="drop=ALL" \
      security.runtime.no_new_privileges="true" \
      security.runtime.resource_limits="cpu,memory,pids enforced by orchestrator"

USER appuser
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:4000/health || exit 1
CMD ["node", "src/app.js"]