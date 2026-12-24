const { z } = require('zod');

/**
 * Validation schemas for admin routes.
 * Co-located with admin.js for easy maintenance.
 *
 * All schemas apply consistent size/range constraints:
 * - strings are bounded (min/max length)
 * - arrays are bounded (max items)
 * - pagination values are bounded (limit/offset ranges)
 * - nested objects are depth-limited
 */

/**
 * Stellar public key: 56-character StrKey starting with 'G' (ed25519 public key).
 * Base32 alphabet (A-Z, 2-7).
 */
const stellarPublicKeySchema = z.string()
  .regex(/^G[A-Z2-7]{55}$/, 'must be a valid Stellar public key')
  .describe('Stellar public key (56-char StrKey starting with G)');

const addIssuerSchema = z.object({
  address: z.string()
    .min(1, 'address is required')
    .describe('Stellar public key of issuer to authorize'),
});

const createApiKeySchema = z.object({
  label: z.string()
    .min(1, 'label is required')
    .max(255, 'label must not exceed 255 characters')
    .describe('Human-readable label for the API key'),
});

const rotateJwtSchema = z.object({
  new_secret: z.string()
    .min(32, 'new_secret must be at least 32 characters')
    .optional()
    .describe('New JWT signing secret (min 32 chars)'),
  new_kid: boundedString({
    min: 1,
    max: LIMITS.SHORT_STRING_MAX,
    label: 'new_kid',
  })
    .optional()
    .describe('Optional key ID for the new secret'),
  reload_from_env: z.boolean()
    .optional()
    .describe('If true, reload JWT secret from environment'),
}).strict().refine(
  (data) => data.new_secret || data.reload_from_env,
  { message: 'Either new_secret or reload_from_env must be provided' }
));

const approveProposalSchema = withDepthLimit(z.object({
  proposal_id: boundedString({
    min: 1,
    max: LIMITS.SHORT_STRING_MAX,
    label: 'proposal_id',
  })
    .uuid('proposal_id must be a valid UUID')
    .describe('UUID of the multi-sig proposal to approve'),
}).strict());

// ---------------------------------------------------------------------------
// Query schemas (admin list endpoints)
// ---------------------------------------------------------------------------

const auditLogQuerySchema = withDepthLimit(z.object({
  limit: paginationLimitSchema,
  offset: paginationOffsetSchema,
  action: boundedString({
    min: 1,
    max: LIMITS.SHORT_STRING_MAX,
    label: 'action',
  }).optional(),
  actor: boundedString({
    min: 1,
    max: LIMITS.SHORT_STRING_MAX,
    label: 'actor',
  }).optional(),
  from: boundedString({
    min: 1,
    max: LIMITS.MEDIUM_STRING_MAX,
    label: 'from',
  }).optional(),
  to: boundedString({
    min: 1,
    max: LIMITS.MEDIUM_STRING_MAX,
    label: 'to',
  }).optional(),
}).strict());

const apiKeysQuerySchema = withDepthLimit(z.object({
  limit: paginationLimitSchema,
  offset: paginationOffsetSchema,
  label: boundedString({
    min: 1,
    max: LIMITS.SHORT_STRING_MAX,
    label: 'label',
  }).optional(),
  active: z.enum(['true', 'false'])
    .optional()
    .describe('Filter by active status'),
}).strict());

/**
 * Propose an admin key rotation / recovery.
 * Requires the new admin address, the approval threshold, and the
 * activation delay (in seconds) before the rotation can be accepted.
 */
const proposeAdminRotationSchema = z.object({
  new_admin: stellarPublicKeySchema
    .describe('Stellar public key of the proposed new admin'),
  threshold: z.number()
    .int('threshold must be an integer')
    .min(1, 'threshold must be at least 1')
    .max(10, 'threshold must not exceed 10')
    .describe('Number of approvals required to accept the rotation'),
  delay_seconds: z.number()
    .int('delay_seconds must be an integer')
    .min(0, 'delay_seconds must be non-negative')
    .max(30 * 24 * 60 * 60, 'delay_seconds must not exceed 30 days')
    .describe('Activation delay in seconds before the rotation can be accepted'),
  emergency: z.boolean()
    .optional()
    .default(false)
    .describe('If true, marks the rotation as an emergency recovery request'),
  reason: z.string()
    .max(1024, 'reason must not exceed 1024 characters')
    .optional()
    .describe('Optional human-readable justification for the rotation'),
});

/**
 * Accept an admin rotation proposal once its delay has elapsed and
 * the threshold of approvals has been met.
 */
const acceptAdminRotationSchema = z.object({
  proposal_id: z.string()
    .min(1, 'proposal_id is required')
    .uuid('proposal_id must be a valid UUID')
    .describe('UUID of the admin rotation proposal to accept'),
});

/**
 * Cancel a pending admin rotation proposal.
 */
const cancelAdminRotationSchema = z.object({
  proposal_id: z.string()
    .min(1, 'proposal_id is required')
    .uuid('proposal_id must be a valid UUID')
    .describe('UUID of the admin rotation proposal to cancel'),
  reason: z.string()
    .min(1, 'reason is required')
    .max(1024, 'reason must not exceed 1024 characters')
    .describe('Human-readable reason for cancelling the rotation'),
});

// ---------------------------------------------------------------------------
// Issuer anomaly review workflow schemas
// ---------------------------------------------------------------------------

/**
 * Identifier for an issuer anomaly alert.
 * Accepts a bounded opaque string (UUID or prefixed alert ID).
 */
const anomalyAlertIdSchema = boundedString({
  min: 1,
  max: LIMITS.SHORT_STRING_MAX,
  label: 'alert_id',
}).describe('Identifier of the issuer anomaly alert');

/**
 * Bounded, privacy-safe review note. Free-form text is capped so that
 * reviewers cannot paste unbounded PII or raw transaction payloads.
 */
const anomalyReviewReasonSchema = boundedString({
  min: 1,
  max: LIMITS.MEDIUM_STRING_MAX,
  label: 'reason',
}).describe('Human-readable justification for the review action');

/**
 * Dismiss an issuer anomaly alert (mark as reviewed, no penalty applied).
 */
const dismissAnomalyAlertSchema = withDepthLimit(z.object({
  alert_id: anomalyAlertIdSchema,
  reason: anomalyReviewReasonSchema,
  suppress_until: boundedString({
    min: 1,
    max: LIMITS.MEDIUM_STRING_MAX,
    label: 'suppress_until',
  })
    .optional()
    .describe('Optional ISO-8601 timestamp until which similar alerts are suppressed'),
}).strict());

/**
 * Escalate an issuer anomaly alert for deeper human review.
 */
const escalateAnomalyAlertSchema = withDepthLimit(z.object({
  alert_id: anomalyAlertIdSchema,
  reason: anomalyReviewReasonSchema,
  priority: z.enum(['low', 'normal', 'high', 'urgent'])
    .optional()
    .default('normal')
    .describe('Escalation priority for the review queue'),
  assignee: boundedString({
    min: 1,
    max: LIMITS.SHORT_STRING_MAX,
    label: 'assignee',
  })
    .optional()
    .describe('Optional reviewer identifier to assign the escalation to'),
}).strict());

/**
 * Query parameters for listing issuer anomaly alerts and their review status.
 */
const anomalyAlertsQuerySchema = withDepthLimit(z.object({
  limit: paginationLimitSchema,
  offset: paginationOffsetSchema,
  status: z.enum(['open', 'dismissed', 'escalated', 'resolved'])
    .optional()
    .describe('Filter by human review status'),
  issuer: stellarPublicKeySchema
    .optional()
    .describe('Filter by issuer Stellar public key'),
// Issuer onboarding status notification schemas (#228)
// ---------------------------------------------------------------------------

/**
 * Query parameters for listing failed notification deliveries.
 * Delivery failures are surfaced to administrators without altering
 * the underlying application state.
 */
const notificationFailureQuerySchema = withDepthLimit(z.object({
  limit: paginationLimitSchema,
  offset: paginationOffsetSchema,
  application_id: boundedString({
    min: 1,
    max: LIMITS.SHORT_STRING_MAX,
    label: 'application_id',
  })
    .uuid('application_id must be a valid UUID')
    .optional()
    .describe('Filter failures by issuer application UUID'),
  status: z.enum(['received', 'needs_changes', 'approved', 'rejected'])
    .optional()
    .describe('Filter failures by the notification status that failed to deliver'),
  channel: z.enum(['email', 'sms', 'webhook'])
    .optional()
    .describe('Filter failures by delivery channel'),
  from: boundedString({
    min: 1,
    max: LIMITS.MEDIUM_STRING_MAX,
    label: 'from',
  }).optional(),
  to: boundedString({
    min: 1,
    max: LIMITS.MEDIUM_STRING_MAX,
    label: 'to',
  }).optional(),
}).strict());

// ---------------------------------------------------------------------------
// Accessibility feedback schemas (#237)
// ---------------------------------------------------------------------------

const ACCESSIBILITY_FEEDBACK_CATEGORIES = [
  'keyboard_navigation',
  'screen_reader',
  'contrast',
  'captions',
  'form_labels',
  'other',
];

const ACCESSIBILITY_FEEDBACK_STATUSES = [
  'new',
  'triaged',
  'in_progress',
  'resolved',
  'closed',
];

/**
 * Submit accessibility feedback.
 * Message length is bounded and callers are asked not to include
 * credentials or patient data.
 */
const accessibilityFeedbackSchema = withDepthLimit(z.object({
  category: z.enum(ACCESSIBILITY_FEEDBACK_CATEGORIES)
    .describe('Category of the reported accessibility barrier'),
  message: boundedString({
    min: 10,
    max: LIMITS.LONG_STRING_MAX,
    label: 'message',
  })
    .describe('Description of the barrier (do not include credentials or patient data)'),
  page_url: boundedString({
    min: 1,
    max: LIMITS.MEDIUM_STRING_MAX,
    label: 'page_url',
  })
    .optional()
    .describe('Optional page or route where the barrier was encountered'),
  contact_email: z.string()
    .email('contact_email must be a valid email address')
    .max(LIMITS.SHORT_STRING_MAX, 'contact_email must not exceed the maximum length')
    .optional()
    .describe('Optional contact email for follow-up'),
}).strict());

/**
 * Triage an accessibility feedback report: set status, category and
 * optionally link it to a remediation issue.
 */
const accessibilityFeedbackTriageSchema = withDepthLimit(z.object({
  status: z.enum(ACCESSIBILITY_FEEDBACK_STATUSES)
    .describe('New triage status for the feedback report'),
  category: z.enum(ACCESSIBILITY_FEEDBACK_CATEGORIES)
    .optional()
    .describe('Re-categorized feedback category'),
  linked_issue: boundedString({
    min: 1,
    max: LIMITS.SHORT_STRING_MAX,
    label: 'linked_issue',
  })
    .optional()
    .describe('Reference to a linked remediation issue (e.g. issue number or URL)'),
  triage_note: boundedString({
    min: 1,
    max: LIMITS.LONG_STRING_MAX,
    label: 'triage_note',
  })
    .optional()
    .describe('Optional internal triage note'),
// Credential self-service schemas (verifier integration credentials)
// ---------------------------------------------------------------------------

/**
 * Identifier for a verifier integration credential.
 * Bounded to prevent oversized inputs; opaque to callers.
 */
const credentialIdSchema = boundedString({
  min: 1,
  max: LIMITS.SHORT_STRING_MAX,
  label: 'credential_id',
})
  .regex(/^[A-Za-z0-9_-]+$/, 'credential_id must contain only letters, digits, underscores, or hyphens')
  .describe('Opaque identifier of a verifier integration credential');

/**
 * Explicit confirmation token required for destructive credential actions.
 * Callers must echo the credential identifier to confirm intent.
 */
const credentialConfirmationSchema = boundedString({
  min: 1,
  max: LIMITS.SHORT_STRING_MAX,
  label: 'confirm',
})
  .describe('Confirmation value echoing the credential identifier');

/**
 * Request rotation of a verifier integration credential.
 * Secrets are never returned; rotation issues a new secret out-of-band.
 */
const rotateCredentialSchema = withDepthLimit(z.object({
  credential_id: credentialIdSchema,
  confirm: credentialConfirmationSchema,
  reason: boundedString({
    min: 1,
    max: LIMITS.MEDIUM_STRING_MAX,
    label: 'reason',
  })
    .optional()
    .describe('Optional human-readable justification for the rotation'),
}).strict().refine(
  (data) => data.confirm === data.credential_id,
  { message: 'confirm must match credential_id', path: ['confirm'] }
));

/**
 * Request revocation of a verifier integration credential.
 * Revocation is irreversible and requires explicit confirmation.
 */
const revokeCredentialSchema = withDepthLimit(z.object({
  credential_id: credentialIdSchema,
  confirm: credentialConfirmationSchema,
  reason: boundedString({
    min: 1,
    max: LIMITS.MEDIUM_STRING_MAX,
    label: 'reason',
  })
    .min(1, 'reason is required')
    .describe('Human-readable reason for revoking the credential'),
}).strict().refine(
  (data) => data.confirm === data.credential_id,
  { message: 'confirm must match credential_id', path: ['confirm'] }
));

/**
 * Query parameters for listing verifier integration credentials.
 * Returns metadata only — never secret material.
 */
const credentialsQuerySchema = withDepthLimit(z.object({
  limit: paginationLimitSchema,
  offset: paginationOffsetSchema,
  status: z.enum(['active', 'rotating', 'revoked', 'expired'])
    .optional()
    .describe('Filter by credential status'),
  integration: boundedString({
    min: 1,
    max: LIMITS.SHORT_STRING_MAX,
    label: 'integration',
  })
    .optional()
    .describe('Filter by verifier integration name'),
}).strict());

module.exports = {
  // limits & helpers (exported for reuse/testing)
  LIMITS,
  boundedString,
  boundedArray,
  paginationLimitSchema,
  paginationOffsetSchema,
  withDepthLimit,

  // write schemas
  addIssuerSchema,
  createApiKeySchema,
  rotateJwtSchema,
  approveProposalSchema,
  proposeAdminRotationSchema,
  acceptAdminRotationSchema,
  cancelAdminRotationSchema,
  dismissAnomalyAlertSchema,
  escalateAnomalyAlertSchema,

  // query schemas
  anomalyAlertsQuerySchema,

  // notification failure schemas (#228)
  notificationFailureQuerySchema,

  // accessibility feedback schemas (#237)
  ACCESSIBILITY_FEEDBACK_CATEGORIES,
  ACCESSIBILITY_FEEDBACK_STATUSES,
  accessibilityFeedbackSchema,
  accessibilityFeedbackTriageSchema,

  // credential self-service schemas
  credentialIdSchema,
  credentialConfirmationSchema,
  rotateCredentialSchema,
  revokeCredentialSchema,
  credentialsQuerySchema,
};