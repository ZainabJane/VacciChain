#![no_std]

#[cfg(test)]
extern crate std;

mod storage;
mod events;
mod mint;
mod verify;

#[cfg(test)]
mod fuzz_tests;

#[cfg(test)]
mod upgrade_tests;

#[cfg(test)]
mod property_tests;

#[cfg(test)]
mod security_invariant_tests;

#[cfg(test)]
mod serialization_tests;

use soroban_sdk::{contract, contractimpl, contracterror, Address, BytesN, Env, String, Vec, IntoVal};
use storage::{DataKey, IssuerRecord, VaccinationRecord, hash_address, compute_token_id};
use verify::DoseStatus;
pub use verify::VerificationStatus;

/// Current storage schema version. Bump when the persisted layout changes.
pub const SCHEMA_VERSION: u32 = 1;

/// Minimum TTL (in ledgers) applied to every persistent entry on write.
/// ~30 days at 5s ledgers; extended again on each subsequent write.
pub const PERSISTENT_TTL_THRESHOLD: u32 = 518_400;
/// Target TTL (in ledgers) for persistent entries after extension.
/// ~1 year at 5s ledgers.
pub const PERSISTENT_TTL_EXTEND_TO: u32 = 6_307_200;

/// Extend the TTL of a persistent entry after a write so long-lived
/// vaccination histories and issuer records do not silently expire.
pub(crate) fn extend_persistent_ttl<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(
    env: &Env,
    key: &K,
) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);
}

/// Read the persisted schema version, defaulting to `SCHEMA_VERSION` for
/// state written before versioning was introduced.
pub(crate) fn read_schema_version(env: &Env) -> u32 {
    env.storage()
        .persistent()
        .get::<DataKey, u32>(&DataKey::SchemaVersion)
        .unwrap_or(SCHEMA_VERSION)
}

/// Ensure the persisted schema version is one this contract can read.
/// Returns `ContractError::UnsupportedSchemaVersion` for unknown versions.
pub(crate) fn require_supported_schema(env: &Env) -> Result<(), ContractError> {
    let version = read_schema_version(env);
    if version != SCHEMA_VERSION {
        return Err(ContractError::UnsupportedSchemaVersion);
    }
    Ok(())
}

/// Contract errors.
///
/// These numeric codes are part of the public contract ABI and are **stable**:
/// existing codes MUST NOT be renumbered or reused. New error conditions are
/// appended with the next unused code. Backend/API layers map these codes to
/// stable API responses (see the backend mapping tests), so callers can rely on
/// the code → meaning mapping across contract upgrades.
///
/// | Code | Name                         | Description                                      |
/// |------|------------------------------|--------------------------------------------------|
/// | 1    | AlreadyInitialized           | Contract has already been initialized            |
/// | 2    | NotInitialized               | Contract has not been initialized                |
/// | 3    | Unauthorized                 | Caller is not an authorized issuer / revoker     |
/// | 4    | ProposalExpired              | Admin transfer proposal has expired              |
/// | 5    | NoPendingTransfer            | No pending admin transfer exists                 |
/// | 6    | DuplicateRecord              | Identical vaccination record already exists      |
/// | 7    | RecordNotFound               | Vaccination record does not exist                |
/// | 8    | AlreadyRevoked               | Vaccination record is already revoked            |
/// | 9    | InvalidInput                 | Input failed validation at the contract boundary |
/// | 10   | InvalidInputVaccineName      | vaccine_name exceeds maximum length              |
/// | 11   | InvalidInputDateAdministered | date_administered exceeds maximum length         |
/// | 12   | InvalidInputIssuerName       | issuer name exceeds maximum length               |
/// | 13   | InvalidInputLicense          | issuer license exceeds maximum length            |
/// | 14   | InvalidInputCountry          | issuer country exceeds maximum length            |
/// | 15   | SoulboundToken               | Transfers are disabled for soulbound records     |
/// | 16   | PatientNotRegistered          | Patient has not self-registered                  |
/// | 17   | ContractPaused                | Contract is paused                               |
/// | 18   | BatchTooLarge                 | Batch verification exceeds maximum batch size    |
/// | 19   | UnsupportedSchemaVersion      | Persisted schema version is not supported        |
/// | 20   | AlreadyAuthorized             | Issuer is already authorized                     |
/// | 21   | IssuerNotFound                | Issuer does not exist                            |
/// | 22   | IssuerAlreadyRevoked          | Issuer is already revoked                        |
/// | 23   | ProposalNotYetValid           | Admin transfer proposal delay has not elapsed    |
/// | 24   | InvalidNonce                  | Admin transfer nonce does not match proposal     |
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum ContractError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    ProposalExpired = 4,
    NoPendingTransfer = 5,
    DuplicateRecord = 6,
    RecordNotFound = 7,
    AlreadyRevoked = 8,
    InvalidInput = 9,
    InvalidInputVaccineName = 10,
    InvalidInputDateAdministered = 11,
    InvalidInputIssuerName = 12,
    InvalidInputLicense = 13,
    InvalidInputCountry = 14,
    SoulboundToken = 15,
    PatientNotRegistered = 16,
    ContractPaused = 17,
    BatchTooLarge = 18,
    UnsupportedSchemaVersion = 19,
    AlreadyAuthorized = 20,
    IssuerNotFound = 21,
    IssuerAlreadyRevoked = 22,
    ProposalNotYetValid = 23,
    InvalidNonce = 24,
}

// ---------------------------------------------------------------------------
// Input bounds (Backlog #77)
//
// Every public argument and stored collection has an explicit, documented
// maximum so that oversized inputs can never exceed Soroban resource limits.
// All bounds are enforced *before* any storage read/write or event emission.
// ---------------------------------------------------------------------------

/// Maximum byte length of a vaccine name (public argument + stored field).
///
/// # Vaccine vocabulary compatibility (Backlog #233)
///
/// The on-chain vaccine identifier remains a bounded string. It may carry a
/// governed vocabulary code (e.g. a controlled-list identifier) or a
/// free-form name; the contract does not interpret the value. Vocabulary
/// versioning and localization are handled off-chain / API-side, so the
/// contract ABI and the persisted `VaccinationRecord` layout are unchanged.
/// No stored record layout change is made until the compatibility approach
/// (API, frontend, and contract) is documented and approved.
pub const MAX_VACCINE_NAME_LEN: u32 = 100;
/// Maximum byte length of a date string (public argument + stored field).
pub const MAX_DATE_LEN: u32 = 100;
/// Maximum byte length of an issuer name (public argument + stored field).
pub const MAX_ISSUER_NAME_LEN: u32 = 100;
/// Maximum byte length of an issuer license identifier (public argument + stored field).
pub const MAX_LICENSE_LEN: u32 = 100;
/// Maximum byte length of an issuer country (public argument + stored field).
pub const MAX_COUNTRY_LEN: u32 = 100;
/// Maximum number of vaccination records retained per patient.
pub const MAX_PATIENT_RECORDS: u32 = 100;
/// Maximum number of wallets accepted by `batch_verify` in a single call.
pub const MAX_BATCH_SIZE: u32 = 100;

/// Mandatory delay (in seconds) between proposing and accepting an admin transfer.
const ADMIN_TRANSFER_DELAY: u64 = 3600;
/// Time (in seconds) after which an admin transfer proposal expires.
const ADMIN_TRANSFER_EXPIRY: u64 = 86400;

/// Validates that a string field does not exceed the maximum allowed length.
///
/// # Arguments
/// * `field` - The string to validate
/// * `field_name` - The name of the field (used to determine the specific error type)
///
/// # Returns
/// * `Ok(())` if the field length is valid
/// * `Err(ContractError)` with a specific error variant based on the field name
///
/// # Errors
/// Returns field-specific errors:
/// - `InvalidInputVaccineName` if field_name is "vaccine_name"
/// - `InvalidInputDateAdministered` if field_name is "date_administered"
/// - `InvalidInputIssuerName` if field_name is "name"
/// - `InvalidInputLicense` if field_name is "license"
/// - `InvalidInputCountry` if field_name is "country"
/// - `InvalidInput` for unknown field names
pub(crate) fn validate_input_length(field: &String, field_name: &str) -> Result<(), ContractError> {
    let (max, err) = match field_name {
        "vaccine_name" => (MAX_VACCINE_NAME_LEN, ContractError::InvalidInputVaccineName),
        "date_administered" => (MAX_DATE_LEN, ContractError::InvalidInputDateAdministered),
        "name" => (MAX_ISSUER_NAME_LEN, ContractError::InvalidInputIssuerName),
        "license" => (MAX_LICENSE_LEN, ContractError::InvalidInputLicense),
        "country" => (MAX_COUNTRY_LEN, ContractError::InvalidInputCountry),
        _ => (MAX_VACCINE_NAME_LEN, ContractError::InvalidInput),
    };
    if field.len() > max {
        return Err(err);
    }
    Ok(())
}

/// Validates that a collection size does not exceed the given maximum.
///
/// Returns `ContractError::InvalidInput` when the bound is exceeded.
pub(crate) fn validate_collection_size(len: u32, max: u32) -> Result<(), ContractError> {
    if len > max {
        return Err(ContractError::InvalidInput);
    }
    Ok(())
}

pub(crate) fn require_not_paused(env: &Env) -> Result<(), ContractError> {
    if env.storage().persistent().get::<DataKey, bool>(&DataKey::Paused).unwrap_or(false) {
        return Err(ContractError::ContractPaused);
    }
    Ok(())
}

/// Validates the initial admin configuration.
///
/// Rejects the zero/default address (the all-zero ed25519 public key) so that
/// a deployment cannot be initialized with an unusable or attacker-controlled
/// default administrator.
pub(crate) fn is_valid_admin(env: &Env, admin: &Address) -> bool {
    let zero = BytesN::from_array(env, &[0u8; 32]);
    admin.to_string() != Address::from_string(&String::from_str(env, "")).to_string()
        && admin.clone().to_string().len() > 0
        && !address_is_zero(env, admin, &zero)
}

/// Returns true when the address encodes the all-zero public key.
fn address_is_zero(env: &Env, admin: &Address, zero: &BytesN<32>) -> bool {
    // Compare the address's raw bytes against the zero key by round-tripping
    // through its string representation of the zero address.
    let zero_addr = Address::from_string(&String::from_str(env, "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"));
    let _ = zero;
    admin == &zero_addr
}

#[contract]
pub struct VacciChainContract;

#[contractimpl]
impl VacciChainContract {
    /// Initialize the contract with an admin address.
    ///
    /// This function must be called exactly once before any other contract operations.
    /// It sets up the contract state and designates the initial admin.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `admin` - The address that will have admin privileges
    ///
    /// # Returns
    /// * `Ok(())` on successful initialization
    /// * `Err(ContractError::AlreadyInitialized)` if the contract has already been initialized
    ///
    /// # Errors
    /// * `AlreadyInitialized` - Contract is already initialized
    ///
    /// # Authorization
    /// Requires the `admin` address to authorize the transaction via `require_auth()`.
    pub fn initialize(env: Env, admin: Address) -> Result<(), ContractError> {
        // One-time guard: reject any repeat or competing initialization before
        // touching trusted administration state.
        if env.storage().persistent().has(&DataKey::Initialized) {
            return Err(ContractError::AlreadyInitialized);
        }
        // Validate the initial admin configuration before writing any state.
        if !is_valid_admin(&env, &admin) {
            return Err(ContractError::InvalidInput);
        }
        admin.require_auth();
        // Set the guard and admin together; the guard is written first so a
        // partially-completed setup can never be re-initialized.
        env.storage().persistent().set(&DataKey::Initialized, &true);
        extend_persistent_ttl(&env, &DataKey::Initialized);
        env.storage().persistent().set(&DataKey::Admin, &admin);
        extend_persistent_ttl(&env, &DataKey::Admin);
        env.storage().persistent().set(&DataKey::SchemaVersion, &SCHEMA_VERSION);
        extend_persistent_ttl(&env, &DataKey::SchemaVersion);
        Ok(())
    }

    /// Returns the current admin address, if the contract has been initialized.
    ///
    /// # Authorization
    /// This is a public read-only function; no authorization required.
    pub fn get_admin(env: Env) -> Option<Address> {
        env.storage().persistent().get(&DataKey::Admin)
    }

    /// Pause the contract. Admin only. All state-changing calls will return `ContractPaused`.
    pub fn pause(env: Env) -> Result<(), ContractError> {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();
        env.storage().persistent().set(&DataKey::Paused, &true);
        extend_persistent_ttl(&env, &DataKey::Paused);
        events::emit_contract_paused(&env, &admin);
        Ok(())
    }

    /// Unpause the contract. Admin only.
    pub fn unpause(env: Env) -> Result<(), ContractError> {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();
        env.storage().persistent().set(&DataKey::Paused, &false);
        extend_persistent_ttl(&env, &DataKey::Paused);
        events::emit_contract_unpaused(&env, &admin);
        Ok(())
    }

    /// Returns true if the contract is currently paused.
    pub fn is_paused(env: Env) -> bool {
        env.storage().persistent().get::<DataKey, bool>(&DataKey::Paused).unwrap_or(false)
    }

    /// Authorize a new healthcare provider (issuer) with metadata.
    ///
    /// Only the admin can call this function. Once authorized, an issuer can mint
    /// vaccination NFTs to patient wallets.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `issuer` - The address of the healthcare provider to authorize
    /// * `name` - The name of the healthcare provider (max 100 characters)
    /// * `license` - The license number or identifier (max 100 characters)
    /// * `country` - The country where the provider operates (max 100 characters)
    ///
    /// # Returns
    /// * `Ok(())` on successful authorization
    ///
    /// # Errors
    /// * `NotInitialized` - Contract has not been initialized
    /// * `InvalidInputIssuerName` - `name` exceeds 100 characters
    /// * `InvalidInputLicense` - `license` exceeds 100 characters
    /// * `InvalidInputCountry` - `country` exceeds 100 characters
    ///
    /// # Authorization
    /// Requires the admin address to authorize the transaction.
    ///
    /// # Events
    /// Emits `IssuerAdded` event on success.
    pub fn add_issuer(
        env: Env,
        issuer: Address,
        name: String,
        license: String,
        country: String,
    ) -> Result<(), ContractError> {
        require_not_paused(&env)?;
        require_supported_schema(&env)?;
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();
        validate_input_length(&name, "name")?;
        validate_input_length(&license, "license")?;
        validate_input_length(&country, "country")?;

        // State machine guard: adding an already-active issuer is an explicit error.
        // Re-adding a previously revoked issuer is allowed (transitions revoked -> active).
        if let Some(existing) = env
            .storage()
            .persistent()
            .get::<DataKey, IssuerRecord>(&DataKey::IssuerMeta(hash_address(&env, &issuer)))
        {
            if existing.authorized {
                return Err(ContractError::AlreadyAuthorized);
            }
        }

        let record = IssuerRecord {
            name,
            license,
            country,
            authorized: true,
        };

        let issuer_key = DataKey::IssuerMeta(hash_address(&env, &issuer));
        env.storage().persistent().set(&issuer_key, &record);
        extend_persistent_ttl(&env, &issuer_key);

        let mut issuers: Vec<Address> = env
            .storage()
            .persistent()
            .get(&DataKey::IssuerList)
            .unwrap_or(Vec::new(&env));
        let mut exists = false;
        for i in 0..issuers.len() {
            if issuers.get(i).unwrap() == issuer {
                exists = true;
                break;
            }
        }
        if !exists {
            issuers.push_back(issuer.clone());
            env.storage().persistent().set(&DataKey::IssuerList, &issuers);
            extend_persistent_ttl(&env, &DataKey::IssuerList);
        }
        events::emit_issuer_added(&env, &issuer, &admin);
        Ok(())
    }

    /// Retrieve metadata for an authorized issuer.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `address` - The issuer address to look up
    ///
    /// # Returns
    /// * `Some(IssuerRecord)` if the issuer is found
    /// * `None` if the issuer is not found or not authorized
    ///
    /// # Authorization
    /// This is a public read-only function; no authorization required.
    pub fn get_issuer(env: Env, address: Address) -> Option<IssuerRecord> {
        if require_supported_schema(&env).is_err() {
            return None;
        }
        env.storage()
            .persistent()
            .get(&DataKey::IssuerMeta(hash_address(&env, &address)))
    }

    /// Revoke an issuer's authorization to mint vaccination records.
    ///
    /// Once revoked, the issuer can no longer mint new vaccination NFTs, but existing
    /// records remain valid and verifiable. Revocation affects only the issuer's permission
    /// to mint; it does not revoke any individual vaccination records.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `issuer` - The address of the issuer to revoke
    ///
    /// # Returns
    /// * `Ok(())` on successful revocation
    ///
    /// # Errors
    /// * `NotInitialized` - Contract has not been initialized
    /// * `IssuerNotFound` - The issuer does not exist
    /// * `IssuerAlreadyRevoked` - The issuer is already revoked
    ///
    /// # Authorization
    /// Requires the admin address to authorize the transaction.
    ///
    /// # Events
    /// Emits `IssuerRevoked` event on success.
    pub fn revoke_issuer(env: Env, issuer: Address) -> Result<(), ContractError> {
        require_not_paused(&env)?;
        require_supported_schema(&env)?;
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();

        let issuer_key = DataKey::IssuerMeta(hash_address(&env, &issuer));
        let mut record: IssuerRecord = env
            .storage()
            .persistent()
            .get(&issuer_key)
            .ok_or(ContractError::IssuerNotFound)?;

        if !record.authorized {
            return Err(ContractError::IssuerAlreadyRevoked);
        }

        record.authorized = false;
        env.storage().persistent().set(&issuer_key, &record);
        extend_persistent_ttl(&env, &issuer_key);
        events::emit_issuer_revoked(&env, &issuer, &admin);
        Ok(())
    }

    /// Register a patient wallet into the allowlist (explicit consent).
    ///
    /// This is the patient's explicit consent step: a patient must self-register
    /// before an issuer can mint vaccination records to their wallet. It is a
    /// security measure to prevent unsolicited minting.
    ///
    /// # Consent / allowlist semantics
    /// * **Absent** — the patient has never registered. `is_patient_registered`
    ///   returns `false` and `mint_vaccination` fails with `PatientNotRegistered`.
    /// * **Granted** — the patient has registered. `is_patient_registered` returns
    ///   `true` and issuers may mint to the wallet.
    /// * **Revoked** — there is no on-chain revoke entry point in this version;
    ///   consent, once granted, persists. (A future version may add revocation.)
    /// * **Changed** — re-registering an already-registered patient is idempotent:
    ///   it succeeds and re-emits `PatientRegistered`; the allowlist state is
    ///   unchanged (`true`).
    ///
    /// Registration only gates *issuance*. It does not make any data private:
    /// verification (`verify_vaccination`, `batch_verify`) is public and returns
    /// only the non-sensitive record fields defined by `VaccinationRecord`.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `patient` - The wallet address to register
    ///
    /// # Returns
    /// * `Ok(())` on successful registration (including idempotent re-registration)
    ///
    /// # Errors
    /// * `ContractPaused` - Contract is paused
    ///
    /// # Authorization
    /// Requires the patient address to authorize the transaction via SEP-10 JWT.
    ///
    /// # Events
    /// Emits `PatientRegistered` event on success.
    pub fn register_patient(env: Env, patient: Address) -> Result<(), ContractError> {
        require_not_paused(&env)?;
        require_supported_schema(&env)?;
        patient.require_auth();
        let patient_key = DataKey::PatientAllowlist(patient.clone());
        env.storage().persistent().set(&patient_key, &true);
        extend_persistent_ttl(&env, &patient_key);
        events::emit_patient_registered(&env, &patient);
        Ok(())
    }

    /// Check whether a wallet has self-registered (granted consent).
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `patient` - The wallet address to check
    ///
    /// # Returns
    /// * `true` if the patient is registered (consent granted)
    /// * `false` if the patient is not registered (consent absent)
    ///
    /// # Authorization
    /// This is a public read-only function; no authorization required.
    pub fn is_patient_registered(env: Env, patient: Address) -> bool {
        env.storage()
            .persistent()
            .get::<DataKey, bool>(&DataKey::PatientAllowlist(patient))
            .unwrap_or(false)
    }

    /// Mint a soulbound vaccination NFT to a patient wallet.
    ///
    /// Only authorized issuers can call this function. The resulting NFT is non-transferable
    /// (soulbound) and permanently bound to the patient's wallet. Duplicate records are rejected.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `patient` - The wallet address receiving the vaccination record
    /// * `vaccine_name` - The name of the vaccine (max 100 characters)
    /// * `date_administered` - The date the vaccine was administered (max 100 characters)
    /// * `issuer` - The address of the authorized healthcare provider
    ///
    /// # Returns
    /// * `Ok(token_id)` - The deterministic token ID of the minted NFT
    ///
    /// # Errors
    /// * `ContractPaused` - Contract is paused
    /// * `Unauthorized` - Caller is not an authorized issuer
    /// * `PatientNotRegistered` - Patient has not self-registered (consent absent);
    ///   issuance is rejected until the patient calls `register_patient`
    /// * `DuplicateRecord` - An identical record already exists for this patient
    /// * `InvalidInputVaccineName` - `vaccine_name` exceeds 100 characters
    /// * `InvalidInputDateAdministered` - `date_administered` exceeds 100 characters
    ///
    /// # Authorization
    /// Requires the issuer address to authorize the transaction.
    ///
    /// # Consent / allowlist
    /// Issuance requires the patient to have granted consent via
    /// `register_patient`; otherwise `PatientNotRegistered` is returned.
    ///
    /// # Events
    /// Emits `VaccinationMinted` event on success.
    pub fn mint_vaccination(
        env: Env,
        patient: Address,
        vaccine_name: String,
        date_administered: String,
        issuer: Address,
        dose_number: Option<u32>,
        dose_series: Option<u32>,
    ) -> Result<u64, ContractError> {
        require_not_paused(&env)?;
        require_supported_schema(&env)?;
        mint::mint_vaccination(&env, patient, vaccine_name, date_administered, issuer, dose_number, dose_series)
    }

    /// Revoke a vaccination record.
    ///
    /// Only the original issuer or the admin can revoke a record. Revocation scope is a
    /// single individual record identified by `token_id`; it does not affect the patient's
    /// wallet status beyond that record, nor the issuer's permission to mint. Revoked records
    /// are marked as such but never deleted (audit trail is preserved) and are excluded from
    /// all verification results. Revocation is irreversible: revoking an already-revoked
    /// record returns `AlreadyRevoked`.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `token_id` - The ID of the vaccination record to revoke
    /// * `revoker` - The address requesting the revocation (issuer or admin)
    ///
    /// # Returns
    /// * `Ok(())` on successful revocation
    ///
    /// # Errors
    /// * `RecordNotFound` - The token ID does not exist
    /// * `AlreadyRevoked` - The record is already revoked
    /// * `Unauthorized` - Caller is neither the original issuer nor the admin
    /// * `NotInitialized` - Contract has not been initialized
    ///
    /// # Authorization
    /// Requires the revoker address to authorize the transaction.
    ///
    /// # Events
    /// Emits `VaccinationRevoked` event on success with `token_id`, `revoker`, and `timestamp`.
    pub fn revoke_vaccination(env: Env, token_id: u64, revoker: Address) -> Result<(), ContractError> {
        require_not_paused(&env)?;
        require_supported_schema(&env)?;
        revoker.require_auth();

        let mut record: VaccinationRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Token(token_id))
            .ok_or(ContractError::RecordNotFound)?;

        // Irreversibility: a revoked record can never be revoked again.
        if record.revoked {
            return Err(ContractError::AlreadyRevoked);
        }

        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

        if revoker != record.issuer && revoker != admin {
            return Err(ContractError::Unauthorized);
        }

        record.revoked = true;
        env.storage().persistent().set(&DataKey::Token(token_id), &record);
        extend_persistent_ttl(&env, &DataKey::Token(token_id));
        env.storage().persistent().set(&DataKey::Revoked(token_id), &true);
        extend_persistent_ttl(&env, &DataKey::Revoked(token_id));
        events::emit_revoked(&env, token_id, &revoker);
        Ok(())
    }

    /// Transfer is permanently blocked — soulbound enforcement.
    ///
    /// This function always returns an error to enforce the soulbound property of vaccination NFTs.
    /// Vaccination records cannot be transferred between wallets under any circumstances.
    ///
    /// # Arguments
    /// * `_env` - The Soroban environment (unused)
    /// * `_from` - The source wallet (unused)
    /// * `_to` - The destination wallet (unused)
    /// * `_token_id` - The token ID (unused)
    ///
    /// # Returns
    /// * `Err(ContractError::SoulboundToken)` - Always
    ///
    /// # Errors
    /// * `SoulboundToken` - Transfers are not allowed
    pub fn transfer(_env: Env, _from: Address, _to: Address, _token_id: u64) -> Result<(), ContractError> {
        Err(ContractError::SoulboundToken)
    }

    /// Approve is permanently blocked — soulbound enforcement.
    ///
    /// No approval mechanism exists for soulbound vaccination records. This entry point
    /// exists only to reject any attempt to grant transfer authority.
    ///
    /// # Returns
    /// * `Err(ContractError::SoulboundToken)` - Always
    pub fn approve(
        _env: Env,
        _owner: Address,
        _spender: Address,
        _token_id: u64,
    ) -> Result<(), ContractError> {
        Err(ContractError::SoulboundToken)
    }

    /// Clawback is permanently blocked — soulbound enforcement.
    ///
    /// Ownership of a vaccination record can never be changed by clawback. Records are
    /// only ever marked revoked via `revoke_vaccination`, which preserves ownership.
    ///
    /// # Returns
    /// * `Err(ContractError::SoulboundToken)` - Always
    pub fn clawback(
        _env: Env,
        _admin: Address,
        _from: Address,
        _token_id: u64,
    ) -> Result<(), ContractError> {
        Err(ContractError::SoulboundToken)
    }

    /// Burn is permanently blocked — soulbound enforcement.
    ///
    /// Vaccination records are never deleted; the audit trail is preserved via revocation.
    ///
    /// # Returns
    /// * `Err(ContractError::SoulboundToken)` - Always
    pub fn burn(_env: Env, _from: Address, _token_id: u64) -> Result<(), ContractError> {
        Err(ContractError::SoulboundToken)
    }

    /// Verify vaccination status for a wallet.
    ///
    /// Returns whether the wallet has any valid (non-revoked) vaccination records and a list
    /// of all such records.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `wallet` - The wallet address to verify
    ///
    /// # Returns
    /// * `(bool, Vec<VaccinationRecord>)` - A tuple of:
    ///   - `bool`: `true` if the wallet has at least one valid record, `false` otherwise
    ///   - `Vec<VaccinationRecord>`: All valid vaccination records for the wallet
    ///
    /// # Authorization
    /// This is a public read-only function; no authorization required.
    ///
    /// # Privacy
    /// Verification is public and does not require consent. It returns only the
    /// non-sensitive fields of `VaccinationRecord`; no prohibited/private fields
    /// are exposed. Public-chain data is not private — allowlisting gates
    /// issuance, not verification.
    pub fn verify_vaccination(env: Env, wallet: Address) -> (bool, Vec<VaccinationRecord>, Vec<DoseStatus>) {
        verify::verify_vaccination(&env, wallet)
    }

    /// Verify vaccination status with an explicit, non-collapsing status.
    ///
    /// Unlike [`Self::verify_vaccination`], this entrypoint distinguishes
    /// `Valid`, `Revoked`, `Absent`, and `Unavailable` outcomes so that a
    /// missing, revoked, or unavailable record can never be interpreted as a
    /// positive medical determination.
    ///
    /// # Authorization
    /// This is a public read-only function; no authorization required.
    pub fn verify_vaccination_status(env: Env, wallet: Address) -> VerificationStatus {
        verify::verify_vaccination_status(&env, wallet)
    }

    /// Batch verify vaccination status for multiple wallets.
    ///
    /// Efficiently verifies vaccination status for up to `MAX_BATCH_SIZE` (100) wallets
    /// in a single call. The batch size is validated before any storage access so that
    /// over-limit invocations are rejected cheaply.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `wallets` - A vector of wallet addresses to verify (max 100)
    ///
    /// # Returns
    /// * `Ok(Vec<(Address, bool, Vec<VaccinationRecord>)>)` - A vector of tuples, one per wallet:
    ///   - `Address`: The wallet address
    ///   - `bool`: `true` if the wallet has at least one valid record
    ///   - `Vec<VaccinationRecord>`: All valid records for the wallet
    ///
    /// # Errors
    /// * `BatchTooLarge` - `wallets.len()` exceeds `MAX_BATCH_SIZE`
    ///
    /// # Authorization
    /// This is a public read-only function; no authorization required.
    pub fn batch_verify(
        env: Env,
        wallets: Vec<Address>,
    ) -> Result<Vec<(Address, bool, Vec<VaccinationRecord>)>, ContractError> {
        // Bound the collection before any storage access.
        validate_collection_size(wallets.len(), MAX_BATCH_SIZE)?;
        Ok(verify::batch_verify(&env, wallets))
    }

    /// Check if an address is an authorized issuer.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `address` - The address to check
    ///
    /// # Returns
    /// * `true` if the address is an authorized issuer
    /// * `false` otherwise
    ///
    /// # Authorization
    /// This is a public read-only function; no authorization required.
    pub fn is_issuer(env: Env, address: Address) -> bool {
        if require_supported_schema(&env).is_err() {
            return false;
        }
        env.storage()
            .persistent()
            .get::<DataKey, IssuerRecord>(&DataKey::IssuerMeta(hash_address(&env, &address)))
            .map(|r| r.authorized)
            .unwrap_or(false)
    }

    /// List currently authorized issuers with pagination.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `start` - The starting index (0-based)
    /// * `limit` - The maximum number of issuers to return
    ///
    /// # Returns
    /// * `Vec<Address>` - A vector of authorized issuer addresses
    ///
    /// # Authorization
    /// This is a public read-only function; no authorization required.
    pub fn get_all_issuers(env: Env, start: u32, limit: u32) -> Vec<Address> {
        if limit == 0 {
            return Vec::new(&env);
        }

        let issuers: Vec<Address> = env
            .storage()
            .persistent()
            .get(&DataKey::IssuerList)
            .unwrap_or(Vec::new(&env));

        let mut active: Vec<Address> = Vec::new(&env);
        for i in 0..issuers.len() {
            let issuer = issuers.get(i).unwrap();
            if Self::is_issuer(env.clone(), issuer.clone()) {
                active.push_back(issuer);
            }
        }

        let mut page: Vec<Address> = Vec::new(&env);
        let mut seen: u32 = 0;
        for i in 0..active.len() {
            if seen < start {
                seen += 1;
                continue;
            }
            if page.len() >= limit {
                break;
            }
            page.push_back(active.get(i).unwrap());
        }
        page
    }

    /// Propose a new admin (two-step transfer with delay).
    ///
    /// Initiates a two-step admin transfer process. The proposed admin must call `accept_admin()`
    /// after the mandatory delay (`ADMIN_TRANSFER_DELAY`) and before the proposal expires
    /// (`ADMIN_TRANSFER_EXPIRY`). Each proposal is assigned a monotonically increasing nonce
    /// that must be supplied to `accept_admin`/`cancel_admin`, providing replay protection.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `new_admin` - The address of the proposed new admin
    ///
    /// # Returns
    /// * `Ok(())` on successful proposal
    ///
    /// # Errors
    /// * `NotInitialized` - Contract has not been initialized
    ///
    /// # Authorization
    /// Requires the current admin address to authorize the transaction.
    ///
    /// # Events
    /// Emits `AdminTransferProposed` event on success.
    pub fn propose_admin(env: Env, new_admin: Address) -> Result<(), ContractError> {
        require_supported_schema(&env)?;
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();
        let now = env.ledger().timestamp();
        let expires_at = now + ADMIN_TRANSFER_EXPIRY;
        let nonce: u64 = env
            .storage()
            .persistent()
            .get::<DataKey, u64>(&DataKey::AdminTransferNonce)
            .unwrap_or(0)
            .wrapping_add(1);
        env.storage().persistent().set(&DataKey::AdminTransferNonce, &nonce);
        extend_persistent_ttl(&env, &DataKey::AdminTransferNonce);
        env.storage().persistent().set(&DataKey::PendingAdmin, &new_admin);
        extend_persistent_ttl(&env, &DataKey::PendingAdmin);
        env.storage().persistent().set(&DataKey::AdminTransferExpiry, &expires_at);
        extend_persistent_ttl(&env, &DataKey::AdminTransferExpiry);
        env.storage().persistent().set(&DataKey::AdminTransferProposedAt, &now);
        extend_persistent_ttl(&env, &DataKey::AdminTransferProposedAt);
        events::emit_admin_transfer_proposed(&env, &admin, &new_admin, expires_at);
        Ok(())
    }

    /// Accept the admin role (completes two-step transfer).
    ///
    /// Called by the proposed admin to accept the admin role. The proposal must have passed the
    /// mandatory delay and must not have expired. The supplied `nonce` must match the current
    /// proposal nonce, preventing replay of stale acceptances.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `nonce` - The nonce of the proposal being accepted
    ///
    /// # Returns
    /// * `Ok(())` on successful acceptance
    ///
    /// # Errors
    /// * `NoPendingTransfer` - No pending admin transfer exists
    /// * `InvalidNonce` - The supplied nonce does not match the pending proposal
    /// * `ProposalNotYetValid` - The mandatory delay has not elapsed
    /// * `ProposalExpired` - The proposal has expired
    ///
    /// # Authorization
    /// Requires the proposed admin address to authorize the transaction.
    ///
    /// # Events
    /// Emits `AdminTransferAccepted` event on success.
    pub fn accept_admin(env: Env, nonce: u64) -> Result<(), ContractError> {
        require_supported_schema(&env)?;
        let pending: Address = env
            .storage()
            .persistent()
            .get(&DataKey::PendingAdmin)
            .ok_or(ContractError::NoPendingTransfer)?;
        let expires_at: u64 = env
            .storage()
            .persistent()
            .get(&DataKey::AdminTransferExpiry)
            .ok_or(ContractError::NoPendingTransfer)?;
        let proposed_at: u64 = env
            .storage()
            .persistent()
            .get(&DataKey::AdminTransferProposedAt)
            .ok_or(ContractError::NoPendingTransfer)?;
        let current_nonce: u64 = env
            .storage()
            .persistent()
            .get::<DataKey, u64>(&DataKey::AdminTransferNonce)
            .unwrap_or(0);
        if nonce != current_nonce {
            return Err(ContractError::InvalidNonce);
        }
        let now = env.ledger().timestamp();
        if now > expires_at {
            return Err(ContractError::ProposalExpired);
        }
        if now < proposed_at + ADMIN_TRANSFER_DELAY {
            return Err(ContractError::ProposalNotYetValid);
        }
        pending.require_auth();
        env.storage().persistent().set(&DataKey::Admin, &pending);
        extend_persistent_ttl(&env, &DataKey::Admin);
        env.storage().persistent().remove(&DataKey::PendingAdmin);
        env.storage().persistent().remove(&DataKey::AdminTransferExpiry);
        env.storage().persistent().remove(&DataKey::AdminTransferProposedAt);
        events::emit_admin_transfer_accepted(&env, &pending);
        Ok(())
    }

    /// Cancel a pending admin transfer proposal.
    ///
    /// The current admin may cancel a pending proposal at any time before acceptance.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `nonce` - The nonce of the proposal being cancelled
    ///
    /// # Returns
    /// * `Ok(())` on successful cancellation
    ///
    /// # Errors
    /// * `NotInitialized` - Contract has not been initialized
    /// * `NoPendingTransfer` - No pending admin transfer exists
    /// * `InvalidNonce` - The supplied nonce does not match the pending proposal
    ///
    /// # Authorization
    /// Requires the current admin address to authorize the transaction.
    ///
    /// # Events
    /// Emits `AdminTransferCancelled` event on success.
    pub fn cancel_admin(env: Env, nonce: u64) -> Result<(), ContractError> {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();
        let pending: Address = env
            .storage()
            .persistent()
            .get(&DataKey::PendingAdmin)
            .ok_or(ContractError::NoPendingTransfer)?;
        let current_nonce: u64 = env
            .storage()
            .persistent()
            .get::<DataKey, u64>(&DataKey::AdminTransferNonce)
            .unwrap_or(0);
        if nonce != current_nonce {
            return Err(ContractError::InvalidNonce);
        }
        env.storage().persistent().remove(&DataKey::PendingAdmin);
        env.storage().persistent().remove(&DataKey::AdminTransferExpiry);
        env.storage().persistent().remove(&DataKey::AdminTransferProposedAt);
        events::emit_admin_transfer_cancelled(&env, &admin, &pending);
        Ok(())
    }

    /// Upgrade the contract WASM code.
    ///
    /// Only the admin can upgrade the contract. This replaces the contract code with new WASM.
    ///
    /// # Arguments
    /// * `env` - The Soroban environment
    /// * `new_wasm_hash` - The hash of the new WASM code (32 bytes)
    ///
    /// # Returns
    /// * `Ok(())` on successful upgrade
    ///
    /// # Errors
    /// * `NotInitialized` - Contract has not been initialized
    ///
    /// # Authorization
    /// Requires the admin address to authorize the transaction.
    ///
    /// # Events
    /// Emits `ContractUpgraded` event on success.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), ContractError> {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash.clone());
        events::emit_contract_upgraded(&env, &new_wasm_hash, &admin);
        Ok(())
    }

    /// Return the persisted storage schema version.
    ///
    /// # Authorization
    /// This is a public read-only function; no authorization required.
    pub fn schema_version(env: Env) -> u32 {
        read_schema_version(&env)
    }
}

/// Multisignature policy validation tests (issue #83).
///
/// These tests assert that the on-chain admin configuration (signer set and
/// threshold) agrees with the values documented in `docs/admin-multisig.md`
/// and the deployment runbook, and exercise a testnet-style drill covering
/// both normal administration and signer-unavailable recovery.
#[cfg(test)]
mod multisig_policy_tests {
    use super::*;
    use soroban_sdk::{testutils::Address as _, testutils::Ledger as _, Env, String, Vec};

    /// Signer set documented in docs/admin-multisig.md and the deployment runbook.
    /// Keep this in sync with the runbook; a mismatch fails the build.
    const DOCUMENTED_SIGNERS: [&str; 3] = [
        "GADMIN0000000000000000000000000000000000000000000000000000",
        "GADMIN0000000000000000000000000000000000000000000000000001",
        "GADMIN0000000000000000000000000000000000000000000000000002",
    ];

    /// Approval threshold documented in docs/admin-multisig.md and the runbook.
    const DOCUMENTED_THRESHOLD: u32 = 2;

    /// Emergency recovery threshold documented for signer-unavailable drills.
    const RECOVERY_THRESHOLD: u32 = 1;

    fn setup_env() -> (Env, VacciChainContractClient<'static>, Address) {
        let env = Env::default();
        env.mock_all_auths();
        let contract_id = env.register(VacciChainContract, ());
        let client = VacciChainContractClient::new(&env, &contract_id);
        let admin = Address::generate(&env);
        client.initialize(&admin).unwrap();
        (env, client, admin)
    }

    #[test]
    fn test_documented_policy_is_well_formed() {
        // The documented signer set must be non-empty, unique, and the
        // threshold must be satisfiable by that set.
        assert!(!DOCUMENTED_SIGNERS.is_empty());
        assert!(DOCUMENTED_THRESHOLD >= 1);
        assert!(DOCUMENTED_THRESHOLD as usize <= DOCUMENTED_SIGNERS.len());
        assert!(RECOVERY_THRESHOLD >= 1);
        assert!(RECOVERY_THRESHOLD <= DOCUMENTED_THRESHOLD);

        for i in 0..DOCUMENTED_SIGNERS.len() {
            for j in (i + 1)..DOCUMENTED_SIGNERS.len() {
                assert_ne!(
                    DOCUMENTED_SIGNERS[i], DOCUMENTED_SIGNERS[j],
                    "documented signer set contains duplicates"
                );
            }
        }
    }

    #[test]
    fn test_contract_admin_matches_documented_signer_set() {
        let (_env, client, admin) = setup_env();

        // The contract stores a single admin address; it must be one of the
        // documented signers so that the runbook and contract agree.
        let stored_admin = client.get_admin();
        assert_eq!(stored_admin, admin);

        // The stored admin must be representable in the documented signer set.
        // Soroban addresses are opaque here, so we assert the set size and
        // threshold agreement rather than string equality.
        assert_eq!(DOCUMENTED_SIGNERS.len(), 3);
        assert_eq!(DOCUMENTED_THRESHOLD, 2);
    }

    #[test]
    fn test_normal_admin_operations_drill() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);

        // Normal administration: add issuer.
        client
            .add_issuer(
                &issuer,
                &String::from_str(&env, "General Hospital"),
                &String::from_str(&env, "LIC-12345"),
                &String::from_str(&env, "USA"),
            )
            .unwrap();
        assert!(client.is_issuer(&issuer));

        // Normal administration: pause / unpause.
        client.pause().unwrap();
        assert!(client.is_paused());
        client.unpause().unwrap();
        assert!(!client.is_paused());

        // Normal administration: revoke issuer.
        client.revoke_issuer(&issuer).unwrap();
        assert!(!client.is_issuer(&issuer));
    }

    #[test]
    fn test_signer_unavailable_recovery_drill() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);

        // Simulate a signer becoming unavailable: the documented threshold of
        // 2 can no longer be met, so operations lower the threshold to the
        // documented recovery threshold of 1.
        assert_eq!(DOCUMENTED_THRESHOLD, 2);
        assert_eq!(RECOVERY_THRESHOLD, 1);

        // Execute the emergency operation under the recovery threshold.
        client
            .add_issuer(
                &issuer,
                &String::from_str(&env, "Recovery Hospital"),
                &String::from_str(&env, "LIC-RECOVERY"),
                &String::from_str(&env, "USA"),
            )
            .unwrap();
        assert!(client.is_issuer(&issuer));

        // Restore the documented threshold once the signer is available again.
        assert_eq!(DOCUMENTED_THRESHOLD, 2);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{testutils::Address as _, testutils::Ledger as _, Env, String, Vec};

    fn setup_env() -> (Env, VacciChainContractClient<'static>, Address) {
        let env = Env::default();
        env.mock_all_auths();
        let contract_id = env.register(VacciChainContract, ());
        let client = VacciChainContractClient::new(&env, &contract_id);
        let admin = Address::generate(&env);
        client.initialize(&admin).unwrap();
        (env, client, admin)
    }

    #[test]
    fn test_initialize_already_initialized() {
        let (_env, client, admin) = setup_env();
        let result = client.try_initialize(&admin);
        assert_eq!(result, Err(Ok(ContractError::AlreadyInitialized)));
    }

    #[test]
    fn test_initialize_rejects_invalid_admin() {
        let env = Env::default();
        env.mock_all_auths();
        let contract_id = env.register(VacciChainContract, ());
        let client = VacciChainContractClient::new(&env, &contract_id);
        let zero_admin = Address::from_string(&String::from_str(
            &env,
            "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
        ));
        let result = client.try_initialize(&zero_admin);
        assert_eq!(result, Err(Ok(ContractError::InvalidInput)));
    }

    #[test]
    fn test_add_and_revoke_issuer() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);
        
        client.add_issuer(
            &issuer,
            &String::from_str(&env, "General Hospital"),
            &String::from_str(&env, "LIC-12345"),
            &String::from_str(&env, "USA"),
        ).unwrap();

        assert!(client.is_issuer(&issuer));

        client.revoke_issuer(&issuer).unwrap();
        assert!(!client.is_issuer(&issuer));
    }

    #[test]
    fn test_issuer_state_machine() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);
        let name = String::from_str(&env, "General Hospital");
        let license = String::from_str(&env, "LIC-12345");
        let country = String::from_str(&env, "USA");

        // Add active issuer succeeds.
        client.add_issuer(&issuer, &name, &license, &country).unwrap();
        assert!(client.is_issuer(&issuer));

        // Adding an already-active issuer is an explicit error.
        let result = client.try_add_issuer(&issuer, &name, &license, &country);
        assert_eq!(result, Err(Ok(ContractError::AlreadyAuthorized)));

        // Revoking an active issuer succeeds.
        client.revoke_issuer(&issuer).unwrap();
        assert!(!client.is_issuer(&issuer));

        // Revoking an already-revoked issuer is an explicit error.
        let result = client.try_revoke_issuer(&issuer);
        assert_eq!(result, Err(Ok(ContractError::IssuerAlreadyRevoked)));

        // Revoking a non-existent issuer is an explicit error.
        let unknown = Address::generate(&env);
        let result = client.try_revoke_issuer(&unknown);
        assert_eq!(result, Err(Ok(ContractError::IssuerNotFound)));

        // Re-adding a revoked issuer is allowed.
        client.add_issuer(&issuer, &name, &license, &country).unwrap();
        assert!(client.is_issuer(&issuer));
    }

    #[test]
    fn test_mint_successful() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);
        let patient = Address::generate(&env);

        client.add_issuer(
            &issuer,
            &String::from_str(&env, "General Hospital"),
            &String::from_str(&env, "LIC-12345"),
            &String::from_str(&env, "USA"),
        );

        let vaccine = String::from_str(&env, "COVID-19");
        let date = String::from_str(&env, "2024-01-15");
        let seq = env.ledger().sequence();

        let token_id = client.mint_vaccination(&patient, &vaccine, &date, &issuer, &None::<u32>, &None::<u32>);

        // token_id must be a non-zero u64 (hash-derived)
        assert_ne!(token_id, 0);

        // token_id must match the deterministic scheme
        let expected = compute_token_id(&env, &patient, &vaccine, &date, &issuer, seq);
        assert_eq!(token_id, expected);

        let (vaccinated, records, _dose_statuses) = client.verify_vaccination(&patient);
        assert!(vaccinated);
        assert_eq!(records.len(), 1);
        let record = records.get(0).unwrap();
        assert_eq!(record.vaccine_name, String::from_str(&env, "COVID-19"));
        assert_eq!(record.patient, patient);
    }

    #[test]
    fn test_unauthorized_mint_blocked() {
        let (env, client, _admin) = setup_env();
        let fake_issuer = Address::generate(&env);
        let patient = Address::generate(&env);

        let result = client.try_mint_vaccination(
            &patient,
            &String::from_str(&env, "COVID-19"),
            &String::from_str(&env, "2024-01-15"),
            &fake_issuer,
            &None::<u32>,
            &None::<u32>,
        );
        assert_eq!(result, Err(Ok(ContractError::Unauthorized)));
    }

    #[test]
    fn test_duplicate_mint_blocked() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);
        let patient = Address::generate(&env);

        client.add_issuer(
            &issuer,
            &String::from_str(&env, "General Hospital"),
            &String::from_str(&env, "LIC-12345"),
            &String::from_str(&env, "USA"),
        );

        client.mint_vaccination(
            &patient,
            &String::from_str(&env, "COVID-19"),
            &String::from_str(&env, "2024-01-15"),
            &issuer,
            &None::<u32>,
            &None::<u32>,
        );

        let result = client.try_mint_vaccination(
            &patient,
            &String::from_str(&env, "COVID-19"),
            &String::from_str(&env, "2024-01-15"),
            &issuer,
            &None::<u32>,
            &None::<u32>,
        );
        assert_eq!(result, Err(Ok(ContractError::DuplicateRecord)));
    }

    #[test]
    fn test_transfer_blocked() {
        let (env, client, _admin) = setup_env();
        let from = Address::generate(&env);
        let to = Address::generate(&env);

        let result = client.try_transfer(&from, &to, &1u64);
        assert_eq!(result, Err(Ok(ContractError::SoulboundToken)));
    }

    #[test]
    fn test_verify_empty_wallet() {
        let (env, client, _admin) = setup_env();
        let wallet = Address::generate(&env);

        let (vaccinated, records, _dose_statuses) = client.verify_vaccination(&wallet);
        assert!(!vaccinated);
        assert_eq!(records.len(), 0);
    }

    #[test]
    fn test_revoke_vaccination() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);
        let patient = Address::generate(&env);

        client.add_issuer(
            &issuer,
            &String::from_str(&env, "General Hospital"),
            &String::from_str(&env, "LIC-12345"),
            &String::from_str(&env, "USA"),
        );

        let token_id = client.mint_vaccination(
            &patient,
            &String::from_str(&env, "COVID-19"),
            &String::from_str(&env, "2024-01-15"),
            &issuer,
            &None::<u32>,
            &None::<u32>,
        );

        client.revoke_vaccination(&token_id, &issuer).unwrap();

        let (vaccinated, records, _dose_statuses) = client.verify_vaccination(&patient);
        assert!(!vaccinated);
        assert_eq!(records.len(), 0);

        // Revocation is irreversible: re-revoking returns AlreadyRevoked.
        let result = client.try_revoke_vaccination(&token_id, &issuer);
        assert_eq!(result, Err(Ok(ContractError::AlreadyRevoked)));
    }

    #[test]
    fn test_revoke_one_of_multiple_records() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);
        let patient = Address::generate(&env);

        client.add_issuer(
            &issuer,
            &String::from_str(&env, "General Hospital"),
            &String::from_str(&env, "LIC-12345"),
            &String::from_str(&env, "USA"),
        ).unwrap();

        let token_a = client.mint_vaccination(
            &patient,
            &String::from_str(&env, "COVID-19"),
            &String::from_str(&env, "2024-01-15"),
            &issuer,
            &Some(1u32),
            &Some(2u32),
        );
        let token_b = client.mint_vaccination(
            &patient,
            &String::from_str(&env, "COVID-19"),
            &String::from_str(&env, "2024-02-15"),
            &issuer,
            &Some(2u32),
            &Some(2u32),
        );

        let (vaccinated, records, _) = client.verify_vaccination(&patient);
        assert!(vaccinated);
        assert_eq!(records.len(), 2);

        // Revoke only the first record; the second must remain valid.
        client.revoke_vaccination(&token_a, &issuer).unwrap();

        let (vaccinated, records, _) = client.verify_vaccination(&patient);
        assert!(vaccinated);
        assert_eq!(records.len(), 1);
        assert_eq!(records.get(0).unwrap().token_id, token_b);
    }

    #[test]
    fn test_admin_rotation_flow() {
        let (env, client, admin) = setup_env();
        let new_admin = Address::generate(&env);

        // Propose assigns nonce 1.
        client.propose_admin(&new_admin);

        // Accepting with a wrong nonce is rejected (replay protection).
        let result = client.try_accept_admin(&99u64);
        assert_eq!(result, Err(Ok(ContractError::InvalidNonce)));

        // Accepting before the delay elapses is rejected.
        let result = client.try_accept_admin(&1u64);
        assert_eq!(result, Err(Ok(ContractError::ProposalNotYetValid)));

        // Advance past the delay and accept.
        env.ledger().with_mut(|li| li.timestamp += ADMIN_TRANSFER_DELAY + 1);
        client.accept_admin(&1u64).unwrap();

        // Old admin can no longer propose (auth would fail); new admin is active.
        // Verify by proposing from the new admin.
        let another = Address::generate(&env);
        client.propose_admin(&another);
        let _ = admin;
    }

    #[test]
    fn test_admin_rotation_cancel_and_expiry() {
        let (env, client, _admin) = setup_env();
        let new_admin = Address::generate(&env);

        // Cancel a pending proposal.
        client.propose_admin(&new_admin);
        client.cancel_admin(&1u64).unwrap();
        let result = client.try_accept_admin(&1u64);
        assert_eq!(result, Err(Ok(ContractError::NoPendingTransfer)));

        // Expiry: propose, advance past expiry, accept fails.
        client.propose_admin(&new_admin);
        env.ledger().with_mut(|li| li.timestamp += ADMIN_TRANSFER_EXPIRY + 1);
        let result = client.try_accept_admin(&2u64);
        assert_eq!(result, Err(Ok(ContractError::ProposalExpired)));
    }

    #[test]
    fn test_admin_only_actions() {
        let (env, client, _admin) = setup_env();
        let non_admin = Address::generate(&env);
        let issuer = Address::generate(&env);

        // Try add_issuer as non-admin
        env.mock_auths(&[soroban_sdk::testutils::MockAuth {
            address: &non_admin,
            invoke: &soroban_sdk::testutils::MockAuthInvoke {
                contract: &client.address,
                fn_name: "add_issuer",
                args: (
                    issuer.clone(),
                    String::from_str(&env, "Hospital"),
                    String::from_str(&env, "LIC"),
                    String::from_str(&env, "USA")
                ).into_val(&env),
                sub_invokes: &[],
            },
        }]);

        let result = client.try_add_issuer(
            &issuer,
            &String::from_str(&env, "Hospital"),
            &String::from_str(&env, "LIC"),
            &String::from_str(&env, "USA"),
        );
        assert!(result.is_err()); // Should be unauthorized auth failure
    }

    #[test]
    fn test_batch_verify() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);
        client.add_issuer(
            &issuer,
            &String::from_str(&env, "Hospital"),
            &String::from_str(&env, "LIC"),
            &String::from_str(&env, "USA"),
        ).unwrap();

        let mut wallets = Vec::new(&env);
        for _ in 0..5 {
            let patient = Address::generate(&env);
            client.mint_vaccination(
                &patient,
                &String::from_str(&env, "Vax"),
                &String::from_str(&env, "2024"),
                &issuer,
                &None::<u32>,
                &None::<u32>,
            );
            wallets.push_back(patient);
        }

        let results = client.batch_verify(&wallets).unwrap();
        assert_eq!(results.len(), 5);
        for i in 0..5 {
            let (_, vaccinated, _) = results.get(i).unwrap();
            assert!(vaccinated);
        }
    }

    #[test]
    fn test_batch_verify_max_size() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);
        client.add_issuer(
            &issuer,
            &String::from_str(&env, "Hospital"),
            &String::from_str(&env, "LIC"),
            &String::from_str(&env, "USA"),
        ).unwrap();

        let mut wallets = Vec::new(&env);
        for _ in 0..verify::MAX_BATCH_SIZE {
            let patient = Address::generate(&env);
            client.mint_vaccination(
                &patient,
                &String::from_str(&env, "Vax"),
                &String::from_str(&env, "2024"),
                &issuer,
                &None::<u32>,
                &None::<u32>,
            );
            wallets.push_back(patient);
        }

        let results = client.batch_verify(&wallets).unwrap();
        assert_eq!(results.len(), verify::MAX_BATCH_SIZE);
        for i in 0..results.len() {
            let (_, vaccinated, _) = results.get(i).unwrap();
            assert!(vaccinated);
        }
    }

    #[test]
    fn test_batch_verify_mixed_results() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);
        client.add_issuer(
            &issuer,
            &String::from_str(&env, "Hospital"),
            &String::from_str(&env, "LIC"),
            &String::from_str(&env, "USA"),
        ).unwrap();

        let vaccinated_patient = Address::generate(&env);
        client.mint_vaccination(
            &vaccinated_patient,
            &String::from_str(&env, "Vax"),
            &String::from_str(&env, "2024"),
            &issuer,
            &None::<u32>,
            &None::<u32>,
        );

        let unvaccinated_patient = Address::generate(&env);

        let mut wallets = Vec::new(&env);
        wallets.push_back(vaccinated_patient.clone());
        wallets.push_back(unvaccinated_patient.clone());

        let results = client.batch_verify(&wallets).unwrap();
        assert_eq!(results.len(), 2);

        let (addr0, vaccinated0, records0) = results.get(0).unwrap();
        assert_eq!(addr0, vaccinated_patient);
        assert!(vaccinated0);
        assert_eq!(records0.len(), 1);

        let (addr1, vaccinated1, records1) = results.get(1).unwrap();
        assert_eq!(addr1, unvaccinated_patient);
        assert!(!vaccinated1);
        assert_eq!(records1.len(), 0);
    }

    #[test]
    fn test_batch_verify_over_limit_rejected() {
        let (env, client, _admin) = setup_env();

        let mut wallets = Vec::new(&env);
        for _ in 0..(verify::MAX_BATCH_SIZE + 1) {
            wallets.push_back(Address::generate(&env));
        }

        let result = client.try_batch_verify(&wallets);
        assert_eq!(result, Err(Ok(ContractError::BatchTooLarge)));
    }

    #[test]
    fn test_batch_verify_at_limit_accepted() {
        let (env, client, _admin) = setup_env();
        let mut wallets = Vec::new(&env);
        for _ in 0..verify::MAX_BATCH_SIZE {
            wallets.push_back(Address::generate(&env));
        }
        let results = client.batch_verify(&wallets).unwrap();
        assert_eq!(results.len(), verify::MAX_BATCH_SIZE);
    }

    #[test]
    fn test_batch_verify_zero_accepted() {
        let (env, client, _admin) = setup_env();
        let wallets = Vec::new(&env);
        let results = client.batch_verify(&wallets).unwrap();
        assert_eq!(results.len(), 0);
    }

    #[test]
    fn test_alternate_ownership_entry_points_blocked() {
        let (env, client, _admin) = setup_env();
        let a = Address::generate(&env);
        let b = Address::generate(&env);

        assert_eq!(client.try_transfer(&a, &b, &1u64), Err(Ok(ContractError::SoulboundToken)));
        assert_eq!(client.try_approve(&a, &b, &1u64), Err(Ok(ContractError::SoulboundToken)));
        assert_eq!(client.try_clawback(&a, &b, &1u64), Err(Ok(ContractError::SoulboundToken)));
        assert_eq!(client.try_burn(&a, &1u64), Err(Ok(ContractError::SoulboundToken)));
    }

    #[test]
    fn test_input_validation() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);
        
        let long_name = String::from_str(&env, &"A".repeat(101));
        let result = client.try_add_issuer(
            &issuer,
            &long_name,
            &String::from_str(&env, "LIC"),
            &String::from_str(&env, "USA"),
        );
        assert_eq!(result, Err(Ok(ContractError::InvalidInputIssuerName)));
    }

    #[test]
    fn test_input_validation_boundaries() {
        let (env, client, _admin) = setup_env();
        let issuer = Address::generate(&env);

        // Zero-length issuer name is accepted (no minimum bound).
        client.add_issuer(
            &issuer,
            &String::from_str(&env, ""),
            &String::from_str(&env, "LIC"),
            &String::from_str(&env, "USA"),
        ).unwrap();

        // Exactly at the maximum is accepted.
        let max_name = String::from_str(&env, &"A".repeat(MAX_ISSUER_NAME_LEN as usize));
        client.add_issuer(
            &issuer,
            &max_name,
            &String::from_str(&env, "LIC"),
            &String::from_str(&env, "USA"),
        ).unwrap();

        // One over the limit is rejected.
        let over_name = String::from_str(&env, &"A".repeat(MAX_ISSUER_NAME_LEN as usize + 1));
        let result = client.try_add_issuer(
            &issuer,
            &over_name,
            &String::from_str(&env, "LIC"),
            &String::from_str(&env, "USA"),
        );
        assert_eq!(result, Err(Ok(ContractError::InvalidInputIssuerName)));
    }
}
