FROM alpine:3.19@sha256:c5b1261d6d3e43071626931fc004f70149baeba2c8ec672bd4f27761f8e1ad6b

# Base image is pinned to a digest for reproducibility.
# Update cadence: reviewed monthly (and on security advisories) via Renovate,
# which manages this digest and opens PRs for new alpine:3.19 builds.

# Install AWS CLI and tzdata for cron timezone support
RUN apk add --no-cache aws-cli tzdata

# Create a dedicated non-root user for running the backup job
RUN addgroup -S backup && adduser -S -G backup -h /app -s /sbin/nologin backup

WORKDIR /app
COPY backup.sh .
RUN chmod +x backup.sh

# Prepare explicit writable paths for a read-only root filesystem:
# - /var/log/backup.log is the only log file written by cron
# - /var/spool/cron/crontabs holds the crontab and must be writable by crond
# - /tmp is used for transient files
RUN mkdir -p /var/log /var/spool/cron/crontabs /tmp \
    && touch /var/log/backup.log \
    && chown -R backup:backup /app /var/log/backup.log /var/spool/cron/crontabs /tmp \
    && chmod 0644 /var/log/backup.log \
    && chmod 1777 /tmp

# Add crontab entry for daily midnight run (owned by the non-root user)
RUN echo "0 0 * * * /app/backup.sh >> /var/log/backup.log 2>&1" > /var/spool/cron/crontabs/backup \
    && chown backup:backup /var/spool/cron/crontabs/backup \
    && chmod 0600 /var/spool/cron/crontabs/backup

# Run as non-root; capabilities are dropped at runtime (see compose/ECS config)
USER backup

# Keep cron running in foreground
CMD ["crond", "-f", "-l", "2"]