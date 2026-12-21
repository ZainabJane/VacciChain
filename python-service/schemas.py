from pydantic import BaseModel, Field
from typing import List, Optional


# ── Health ────────────────────────────────────────────────────────────────────

class HealthResponse(BaseModel):
    status: str = Field(..., description="Service liveness status", examples=["ok"])


# ── Analytics ─────────────────────────────────────────────────────────────────

# Bounded filter ranges enforced consistently by the API and UI.
ANALYTICS_MAX_WINDOW_DAYS = 365
ANALYTICS_DEFAULT_WINDOW_DAYS = 30
ANALYTICS_MAX_REGION_LENGTH = 64
ANALYTICS_MIN_AGGREGATION_THRESHOLD = 5
ANALYTICS_DEFAULT_AGGREGATION_THRESHOLD = 10


class AnalyticsFilters(BaseModel):
    region: Optional[str] = Field(
        None,
        description=(
            "Optional region code/name filter (case-insensitive, bounded length). "
            "Omit for all regions."
        ),
        min_length=1,
        max_length=ANALYTICS_MAX_REGION_LENGTH,
        examples=["US-CA"],
    )
    window_days: int = Field(
        ANALYTICS_DEFAULT_WINDOW_DAYS,
        description=(
            "Time window in days, counted back from the current time. "
            f"Bounded to 1-{ANALYTICS_MAX_WINDOW_DAYS} days."
        ),
        ge=1,
        le=ANALYTICS_MAX_WINDOW_DAYS,
        examples=[30],
    )


class PrivacyMetadata(BaseModel):
    aggregation_threshold: int = Field(
        ...,
        description=(
            "Minimum group size required before a metric is disclosed. "
            "Groups smaller than this are suppressed to prevent small-group re-identification."
        ),
        ge=ANALYTICS_MIN_AGGREGATION_THRESHOLD,
        examples=[ANALYTICS_DEFAULT_AGGREGATION_THRESHOLD],
    )
    suppressed_groups: int = Field(
        0,
        description="Number of groups suppressed because they fell below the aggregation threshold",
        ge=0,
    )


class SourceStatus(BaseModel):
    status: str = Field(
        ...,
        description="Source status: 'current', 'stale', 'partial', or 'unavailable'",
        examples=["current"],
    )
    last_updated: Optional[str] = Field(
        None,
        description="ISO-8601 UTC timestamp of the most recent successful data refresh (safe, non-sensitive)",
        examples=["2024-03-15T12:00:00Z"],
    )
    stale: bool = Field(
        False,
        description="True when the underlying data is older than the freshness threshold",
    )
    partial: bool = Field(
        False,
        description="True when the data covers only part of the requested window or region",
    )
    message: Optional[str] = Field(
        None,
        description="Human-readable explanation of the source status, if not current",
    )


class VaccinationRatesResponse(BaseModel):
    note: str = Field(..., description="Data-source note for this placeholder response")
    sample: dict = Field(
        ...,
        description="Map of vaccine name → total administrations",
        examples=[{"COVID-19": 1240, "Influenza": 870}],
    )
    filters: AnalyticsFilters = Field(
        ...,
        description="Effective filters applied to this response",
    )
    privacy: PrivacyMetadata = Field(
        ...,
        description="Privacy thresholds applied to this response",
    )
    source: SourceStatus = Field(
        ...,
        description="Freshness and provenance of the underlying data",
    )


class IssuerStat(BaseModel):
    issuer: str = Field(..., description="Stellar public key of the issuer", examples=["GABC...XYZ"])
    total_issued: int = Field(..., description="Total vaccination NFTs minted by this issuer", ge=0)
    last_active: str = Field(..., description="ISO-8601 date of most recent mint", examples=["2024-03-15"])


class IssuerActivityResponse(BaseModel):
    note: str = Field(..., description="Data-source note for this placeholder response")
    sample: List[IssuerStat]
    filters: AnalyticsFilters = Field(
        ...,
        description="Effective filters applied to this response",
    )
    privacy: PrivacyMetadata = Field(
        ...,
        description="Privacy thresholds applied to this response",
    )
    source: SourceStatus = Field(
        ...,
        description="Freshness and provenance of the underlying data",
    )


class AnomalyResponse(BaseModel):
    note: str = Field(..., description="Detection methodology description")
    flagged_issuers: List[str] = Field(
        ...,
        description="Stellar addresses of issuers flagged for unusual mint volume (>50 mints/hour)",
    )
    filters: AnalyticsFilters = Field(
        ...,
        description="Effective filters applied to this response",
    )
    privacy: PrivacyMetadata = Field(
        ...,
        description="Privacy thresholds applied to this response",
    )
    source: SourceStatus = Field(
        ...,
        description="Freshness and provenance of the underlying data",
    )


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
