from pydantic import BaseModel, Field
from typing import List, Optional
from enum import Enum


# ── Health ────────────────────────────────────────────────────────────────────

class HealthResponse(BaseModel):
    status: str = Field(..., description="Service liveness status", examples=["ok"])


# ── Analytics ─────────────────────────────────────────────────────────────────

class VaccinationRatesResponse(BaseModel):
    note: str = Field(..., description="Data-source note for this placeholder response")
    sample: dict = Field(
        ...,
        description="Map of vaccine name → total administrations",
        examples=[{"COVID-19": 1240, "Influenza": 870}],
    )


class IssuerStat(BaseModel):
    issuer: str = Field(..., description="Stellar public key of the issuer", examples=["GABC...XYZ"])
    total_issued: int = Field(..., description="Total vaccination NFTs minted by this issuer", ge=0)
    last_active: str = Field(..., description="ISO-8601 date of most recent mint", examples=["2024-03-15"])


class IssuerActivityResponse(BaseModel):
    note: str = Field(..., description="Data-source note for this placeholder response")
    sample: List[IssuerStat]


class AnomalyReviewStatus(str, Enum):
    pending = "pending"
    dismissed = "dismissed"
    escalated = "escalated"


class AnomalyEvidenceSummary(BaseModel):
    """Bounded, privacy-safe evidence for a single anomaly alert.

    Only aggregate counters and coarse time buckets are exposed; no wallet
    addresses, patient data, or raw transaction payloads are included.
    """

    window_start: str = Field(..., description="ISO-8601 start of the detection window", examples=["2024-03-15T00:00:00Z"])
    window_end: str = Field(..., description="ISO-8601 end of the detection window", examples=["2024-03-15T01:00:00Z"])
    mint_count: int = Field(..., description="Number of mints observed in the window", ge=0)
    distinct_wallets: int = Field(..., description="Number of distinct recipient wallets in the window", ge=0)
    threshold_mints_per_hour: int = Field(..., description="Configured mint threshold that triggered the alert", ge=0)
    baseline_mints_per_hour: Optional[float] = Field(
        None,
        description="Rolling baseline mint rate for this issuer, if available",
        ge=0,
    )
    sample_tx_hashes: List[str] = Field(
        default_factory=list,
        description="Up to a small bounded number of truncated transaction hashes for reviewer context",
        max_length=5,
    )


class AnomalyAlert(BaseModel):
    issuer: str = Field(..., description="Stellar public key of the flagged issuer", examples=["GABC...XYZ"])
    status: AnomalyReviewStatus = Field(
        AnomalyReviewStatus.pending,
        description="Human review status of this alert",
    )
    detected_at: str = Field(..., description="ISO-8601 timestamp when the alert was raised")
    evidence: AnomalyEvidenceSummary = Field(..., description="Bounded, privacy-safe evidence summary")
    reviewed_by: Optional[str] = Field(None, description="Actor who last reviewed the alert")
    reviewed_at: Optional[str] = Field(None, description="ISO-8601 timestamp of the last review action")
    review_reason: Optional[str] = Field(None, description="Reason recorded for the last review action")


class AnomalyResponse(BaseModel):
    note: str = Field(..., description="Detection methodology description")
    flagged_issuers: List[str] = Field(
        ...,
        description="Stellar addresses of issuers flagged for unusual mint volume (>50 mints/hour)",
    )
    alerts: List[AnomalyAlert] = Field(
        default_factory=list,
        description="Structured anomaly alerts with evidence summaries and review status",
    )
    thresholds: dict = Field(
        default_factory=dict,
        description="Effective detection thresholds for the current environment",
    )


class AnomalyReviewActionRequest(BaseModel):
    actor: str = Field(..., description="Identifier of the human reviewer performing the action", min_length=1, max_length=128)
    reason: str = Field(..., description="Justification for the review action", min_length=1, max_length=1000)
    status: AnomalyReviewStatus = Field(
        ...,
        description="Target review status (dismissed or escalated)",
    )


class AnomalyReviewActionResponse(BaseModel):
    issuer: str = Field(..., description="Stellar public key of the reviewed issuer")
    prior_status: AnomalyReviewStatus = Field(..., description="Review status before the action")
    status: AnomalyReviewStatus = Field(..., description="Review status after the action")
    actor: str = Field(..., description="Identifier of the human reviewer")
    reason: str = Field(..., description="Justification recorded for the action")
    timestamp: str = Field(..., description="ISO-8601 timestamp when the action was recorded")


# ── Batch ─────────────────────────────────────────────────────────────────────

class BatchVerifyRequest(BaseModel):
    wallets: List[str] = Field(
        ...,
        description=(
            "List of Stellar public-key addresses to verify. Hard limit is 100; "
            "the effective maximum may be lowered via the BATCH_MAX_SIZE "
            "environment variable (documented limits: 1-100)."
        ),
        min_length=1,
        max_length=100,
        examples=[["GABC...XYZ", "GDEF...UVW"]],
    )


class WalletResult(BaseModel):
    wallet: str = Field(..., description="Stellar public-key address that was checked")
    vaccinated: Optional[bool] = Field(None, description="True if at least one valid vaccination record exists")
    record_count: Optional[int] = Field(None, description="Number of vaccination records found", ge=0)
    error: Optional[str] = Field(None, description="Error message if this wallet could not be verified")


class BatchVerifyResponse(BaseModel):
    results: List[WalletResult] = Field(..., description="Per-wallet verification results")
    total: int = Field(..., description="Number of wallets processed", ge=0)
    request_id: Optional[str] = Field(
        None,
        description="Optional correlation ID echoed back for tracing this batch request",
    )
