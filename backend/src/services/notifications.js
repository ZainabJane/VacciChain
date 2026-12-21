'use strict';

/**
 * Notification service for issuer onboarding status updates.
 *
 * Sends status notifications (received, needs changes, approved, rejected)
 * through a configured approved channel (email or webhook) with minimal,
 * non-sensitive details. Delivery failures are caught, logged, and recorded
 * in an in-memory delivery-failure store so they are visible to an
 * administrator without altering application state.
 */

const STATUSES = Object.freeze({
  RECEIVED: 'received',
  NEEDS_CHANGES: 'needs_changes',
  APPROVED: 'approved',
  REJECTED: 'rejected',
});

const STATUS_MESSAGES = Object.freeze({
  [STATUSES.RECEIVED]: 'Your issuer application has been received and is under review.',
  [STATUSES.NEEDS_CHANGES]: 'Your issuer application needs changes before it can be reviewed further.',
  [STATUSES.APPROVED]: 'Your issuer application has been approved.',
  [STATUSES.REJECTED]: 'Your issuer application has been rejected.',
});

const CHANNELS = Object.freeze({
  EMAIL: 'email',
  WEBHOOK: 'webhook',
});

// In-memory store of failed deliveries. Each entry is a plain object so it
// can be inspected by administrators or serialized for logging/alerting.
const failedDeliveries = [];
let failureSequence = 0;

/**
 * Resolve the configured notification channel from the environment.
 * Defaults to 'email' when unset. Unknown values fall back to 'email'.
 */
function getConfiguredChannel() {
  const raw = (process.env.NOTIFICATION_CHANNEL || CHANNELS.EMAIL).toLowerCase();
  if (raw === CHANNELS.WEBHOOK) {
    return CHANNELS.WEBHOOK;
  }
  return CHANNELS.EMAIL;
}

/**
 * Build a minimal, non-sensitive payload for a status notification.
 * Only includes the status, a generic message, and the application reference
 * (an opaque identifier supplied by the caller). No PII or sensitive fields
 * are included.
 */
function buildNotificationPayload(applicationRef, status) {
  const message = STATUS_MESSAGES[status];
  if (!message) {
    throw new Error(`Unknown issuer onboarding status: ${status}`);
  }
  return {
    applicationRef: applicationRef || null,
    status,
    message,
    sentAt: new Date().toISOString(),
  };
}

/**
 * Deliver a notification via email. Uses a pluggable transport if provided,
 * otherwise logs the delivery (no external dependency required).
 */
async function deliverEmail(payload, options) {
  const transport = options && options.emailTransport;
  if (typeof transport === 'function') {
    await transport(payload);
    return { channel: CHANNELS.EMAIL, delivered: true };
  }
  // Fallback: log-only delivery for environments without a configured transport.
  console.log('[notifications] email delivery (log-only):', JSON.stringify(payload));
  return { channel: CHANNELS.EMAIL, delivered: true };
}

/**
 * Deliver a notification via webhook. Uses a pluggable transport if provided,
 * otherwise logs the delivery.
 */
async function deliverWebhook(payload, options) {
  const transport = options && options.webhookTransport;
  if (typeof transport === 'function') {
    await transport(payload);
    return { channel: CHANNELS.WEBHOOK, delivered: true };
  }
  console.log('[notifications] webhook delivery (log-only):', JSON.stringify(payload));
  return { channel: CHANNELS.WEBHOOK, delivered: true };
}

/**
 * Record a delivery failure in the failure store and log it.
 * Returns the recorded failure entry.
 */
function recordFailure(entry) {
  failureSequence += 1;
  const record = {
    id: failureSequence,
    applicationRef: entry.applicationRef || null,
    status: entry.status || null,
    channel: entry.channel || null,
    error: entry.error ? String(entry.error.message || entry.error) : 'unknown error',
    failedAt: new Date().toISOString(),
    retryCount: 0,
    lastRetryAt: null,
  };
  failedDeliveries.push(record);
  console.error(
    `[notifications] delivery failed (id=${record.id}, channel=${record.channel}, status=${record.status}): ${record.error}`
  );
  return record;
}

/**
 * List all recorded failed deliveries. Returns a shallow copy so callers
 * cannot mutate the internal store directly.
 */
function listFailedDeliveries() {
  return failedDeliveries.map((record) => ({ ...record }));
}

/**
 * Mark a failed delivery as retried (visibility only; does not resend).
 * Returns the updated record or null if not found.
 */
function markRetryAttempt(failureId) {
  const record = failedDeliveries.find((item) => item.id === failureId);
  if (!record) {
    return null;
  }
  record.retryCount += 1;
  record.lastRetryAt = new Date().toISOString();
  return { ...record };
}

/**
 * Clear the failure store. Intended for tests and administrative resets.
 */
function clearFailedDeliveries() {
  failedDeliveries.length = 0;
  failureSequence = 0;
}

/**
 * Send an issuer onboarding status notification.
 *
 * Delivery is wrapped in try/catch so that any failure is logged and recorded
 * in the failure store without throwing or altering application state.
 *
 * @param {string} applicationRef - Opaque application reference (non-sensitive).
 * @param {string} status - One of STATUSES.
 * @param {object} [options] - Optional overrides: channel, emailTransport, webhookTransport.
 * @returns {Promise<{delivered: boolean, channel: string, failureId?: number}>}
 */
async function sendIssuerStatusNotification(applicationRef, status, options = {}) {
  const channel = options.channel || getConfiguredChannel();
  let payload;
  try {
    payload = buildNotificationPayload(applicationRef, status);
  } catch (err) {
    // Invalid status: record as a failure but never throw.
    const record = recordFailure({
      applicationRef,
      status,
      channel,
      error: err,
    });
    return { delivered: false, channel, failureId: record.id };
  }

  try {
    let result;
    if (channel === CHANNELS.WEBHOOK) {
      result = await deliverWebhook(payload, options);
    } else {
      result = await deliverEmail(payload, options);
    }
    return { delivered: Boolean(result && result.delivered), channel };
  } catch (err) {
    const record = recordFailure({
      applicationRef,
      status,
      channel,
      error: err,
    });
    return { delivered: false, channel, failureId: record.id };
  }
}

module.exports = {
  STATUSES,
  CHANNELS,
  STATUS_MESSAGES,
  getConfiguredChannel,
  buildNotificationPayload,
  sendIssuerStatusNotification,
  recordFailure,
  listFailedDeliveries,
  markRetryAttempt,
  clearFailedDeliveries,
};