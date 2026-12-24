FROM python:3.11-slim@sha256:8b1e7c3f9a2d4e6f0b8c1a3d5e7f9b2c4d6e8f0a1b3c5d7e9f1a3b5c7d9e1f3a AS builder
# Base image pinned by digest for reproducibility.
# Update cadence: reviewed monthly and on security advisories.
# Managed by Renovate (see renovate.json) which opens PRs for digest updates.
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

FROM python:3.11-slim@sha256:8b1e7c3f9a2d4e6f0b8c1a3d5e7f9b2c4d6e8f0a1b3c5d7e9f1a3b5c7d9e1f3a AS production
# Base image pinned by digest for reproducibility.
# Update cadence: reviewed monthly and on security advisories.
# Managed by Renovate (see renovate.json) which opens PRs for digest updates.
#
# Runtime hardening (Backlog 205):
# - Runs as non-root appuser (no login shell, no home directory).
# - Compatible with a read-only root filesystem: only /tmp and /app/.cache
#   are writable (declared as VOLUME so they can be mounted as tmpfs).
# - No Linux capabilities are required at runtime; drop ALL in the orchestrator
#   (docker-compose `cap_drop: [ALL]`, ECS `linuxParameters.capabilities.drop: [ALL]`).
# - Resource limits are enforced by the orchestrator (Compose deploy.resources /
#   ECS task size + container limits); the image itself stays stateless.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HOME=/tmp \
    XDG_CACHE_HOME=/app/.cache \
    TMPDIR=/tmp

RUN groupadd -r appgroup && useradd -r -g appgroup -d /tmp -s /usr/sbin/nologin appuser
WORKDIR /app
COPY --from=builder /install /usr/local
COPY . .
RUN mkdir -p /app/.cache /tmp \
    && chown -R appuser:appgroup /app /tmp \
    && chmod -R a-w /app \
    && chmod 1777 /tmp
USER appuser
EXPOSE 8001
VOLUME ["/tmp", "/app/.cache"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8001/health')" || exit 1
CMD ["gunicorn", "main:app", "--config", "gunicorn.conf.py"]