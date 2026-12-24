# ADR-002: Soulbound Token Design for Vaccination Records

## Status
Accepted

> **Privacy note:** This decision is subject to the privacy impact assessment in
> `docs/privacy/pia-immutable-records.md`, which evaluates the risks of linking wallet
> addresses to vaccination data on a public ledger. Stakeholder approval of the
> public-chain model is tracked there; the mitigations listed below are required
> conditions of this ADR.

## Context
VacciChain needs to issue vaccination records that are:
- Non-transferable to prevent fraud and black markets
- Permanently tied to the patient's identity
- Verifiable by third parties (schools, employers, border agencies)
- Revocable in case of errors or updates
- Compliant with healthcare data regulations

Traditional NFTs are transferable by design, which creates risks for vaccination records including unauthorized transfers, identity fraud, and creation of vaccination black markets.

## Decision
We implemented soulbound vaccination NFTs using contract-level transfer restrictions. Every public entry point that could change token ownership is explicitly rejected at the contract level. Rejected operations return `ContractError::SoulboundToken` (a typed contract error) rather than panicking, so callers receive a deterministic error code and no storage is mutated and no events are emitted on the failure path.

### Ownership-changing entry points (all rejected)
The following public operations are the complete set of paths that could alter ownership. Each is enforced to fail with `ContractError::SoulboundToken`:

- `transfer(env, from, to, token_id)` — direct transfer; rejected.
- `transfer_from(env, spender, from, to, token_id)` — delegated transfer; rejected.
- `safe_transfer(env, from, to, token_id)` — safe-transfer variant; rejected.
- `safe_transfer_from(env, spender, from, to, token_id)` — safe delegated transfer; rejected.
- `approve(env, owner, spender, token_id)` — approval grant; rejected (no approvals exist, so no delegated transfer can ever be authorized).
- `set_approval_for_all(env, owner, operator, approved)` — operator approval; rejected.
- `clawback(env, admin, from, token_id)` — admin clawback; rejected (records are revoked, never reassigned).
- `burn(env, owner, token_id)` — burn; rejected (no burn path exists).

Because approvals cannot be created and no clawback/burn/transfer path exists, there is no alternate entry point (direct, delegated, admin, or batch) that can move a token between wallets. Revocation is the only state change available and it does not change ownership.

### Threat model and tests
- The threat-model matrix enumerating each ownership-changing operation, its trust assumptions, and its rejection behavior is documented in `docs/security/soulbound-threat-model.md`.
- Negative contract tests in `contracts/vaccination/src/test.rs` assert that each operation above returns `ContractError::SoulboundToken`, leaves token ownership and approval storage unchanged, and emits no events on the failure path.

## Consequences

### Positive
- **Fraud prevention**: No possibility of unauthorized transfer or sale of vaccination records
- **Identity binding**: Records remain permanently associated with the patient's wallet
- **Regulatory compliance**: Meets healthcare data portability requirements without transferability
- **Simple enforcement**: Single point of control in the smart contract
- **Gas efficiency**: No complex transfer logic to execute
- **Audit trail**: All vaccination events remain traceable to original recipient

### Negative
- **Wallet loss risk**: If a patient loses their wallet, vaccination records are inaccessible until account access is restored
- **No token transfer recovery**: Records cannot be moved to a new wallet address; recovery restores access to the existing wallet, not ownership of the token
- **Inflexibility**: Cannot accommodate legitimate transfer scenarios (e.g., legal guardianship changes)
- **User experience**: Users must understand they cannot transfer records like regular NFTs
- **Linkability**: A wallet address is a stable pseudonymous identifier. Because records are
  immutable and permanently bound to that address, every vaccination event for a patient is
  correlatable on-chain, and any off-chain disclosure that maps an address to a person
  deanonymizes the patient's full vaccination history
- **Erasure limits**: Soulbound records cannot be burned or reassigned, so a patient's right to
  erasure or rectification cannot be satisfied on-chain; only revocation (a status flag) is
  available, and the original record remains readable in ledger history
- **Consent**: On-chain data is public and effectively irreversible, so consent must be
  obtained before issuance and must describe the permanence of the record

### Privacy trade-offs and required mitigations
The privacy impact assessment (`docs/privacy/pia-immutable-records.md`) documents the
linkability, retention, consent, and erasure-limit risks above. The following mitigations are
required for the public-chain model to remain acceptable:

- **Data minimization**: Only a commitment/hash of the vaccination record and the minimum
  status fields needed for verification are written on-chain; clinical details stay off-chain.
- **No direct identifiers**: Names, dates of birth, and document numbers are never written
  on-chain; verification resolves the patient by wallet address only.
- **Explicit, informed consent**: Patients are informed before issuance that the record is
  public, permanent, and non-transferable, and consent is recorded off-chain.
- **Erasure handling**: Because on-chain erasure is impossible, revocation is the documented
  remedy; the PIA records the legal basis and the residual risk accepted for this limitation.
- **Linkability controls**: Wallet addresses are not reused across unrelated contexts where
  avoidable, and third-party verifiers receive only the specific verification result they need
  rather than bulk record access.
- **Retention**: Off-chain personal data is retained only as long as required and is deleted
  independently of the immutable on-chain commitment.

Product and legal stakeholders must approve whether the current public-chain model is
acceptable given these residual risks; approval and any conditions are recorded in the PIA.

## Patient Account and Lost-Wallet Recovery Policy (Backlog #225)

### Decision
Soulbound non-transferability is preserved. Recovery never transfers token ownership between wallets. Instead, recovery restores the patient's access to the existing wallet/keys or to their account access, so the patient can again interact with the records already bound to that wallet address.

Recovery is strictly an access-restoration process. It does not modify, reassign, or delete immutable chain records: the vaccination record, its original wallet binding, and its on-chain history remain unchanged. Any correction to a record is handled through the existing revocation/update flows, not through recovery.

### Dependency on approved threat model and identity proofing
Implementation of any recovery flow is blocked until the recovery threat model and the supported identity-proofing process are reviewed and approved. The approved threat model must address, at minimum, unauthorized ownership takeover, social engineering of support staff, replay of recovery evidence, and collusion or compromise of recovery approvers. The approved identity-proofing process defines which evidence is accepted to prove control of the patient account.

### Documentation requirement
Product documentation must clearly distinguish:
- **Wallet recovery**: restoring the patient's access to their existing wallet/keys or account so they can use the records already bound to that address.
- **Changing immutable chain records**: not possible through recovery; records are never modified, reassigned, or deleted by a recovery flow.

### Consequences
- **Positive**: Patients are not permanently locked out after losing a wallet, while the anti-fraud guarantees of soulbound tokens remain intact.
- **Negative**: Recovery depends on a separately approved threat model and identity-proofing process; no recovery flow may ship before that approval.
=======

## Alternatives Considered

### Transferable NFTs with Transfer Restrictions
- **Pros**: Flexible, allows legitimate transfers, familiar UX
- **Cons**: Complex logic, potential for exploits, regulatory concerns
- **Rejected**: Transfer complexity creates security risks for healthcare data

### Off-chain Binding with On-chain References
- **Pros**: Can implement recovery mechanisms, flexible identity management
- **Cons**: Centralized trust, additional infrastructure, privacy concerns
- **Rejected**: Defeats purpose of on-chain verification and decentralization

### Multi-signature Controlled Transfers
- **Pros**: Allows controlled transfers with multiple approvals
- **Cons**: Complex implementation, gas costs, coordination overhead
- **Rejected**: Too complex for simple vaccination record use case

### Time-locked Transfers
- **Pros**: Allows transfers after cooling-off period
- **Cons**: Still enables transfer markets, timing attacks possible
- **Rejected**: Any transferability creates fraud potential

## Implementation Notes
- All ownership-changing functions return `ContractError::SoulboundToken`; they do not panic
- Soulbound enforcement is at contract level, not UI level
- No `approve` / `set_approval_for_all` paths exist; approval attempts are rejected
- No `clawback` or `burn` paths exist; attempts are rejected
- Records can be revoked but not transferred or reassigned
- Lost-wallet recovery restores access to the existing wallet/keys or account access; it never transfers token ownership and never modifies or deletes immutable chain records
- Recovery implementation is gated on the approved recovery threat model and identity-proofing process (Backlog #225)
- Verification functions work directly on patient wallet address
- Batch verification supported for efficiency
- Threat-model matrix: `docs/security/soulbound-threat-model.md`
- Negative tests: `contracts/vaccination/src/test.rs` (assert error code, unchanged storage, no events)

```rust
// Transfer is permanently blocked — soulbound enforcement returns a typed error
pub fn transfer(env: Env, _from: Address, _to: Address, _token_id: u64) -> Result<(), ContractError> {
    Err(ContractError::SoulboundToken)
}
```

## References
- [Soulbound Tokens Concept - Vitalik Buterin](https://vitalik.ca/general/2022/01/26/soulbound.html)
- [ERC-721 Non-Fungible Token Standard](https://eips.ethereum.org/EIPS/eip-721)
- [Soroban Contract Documentation](https://soroban.stellar.org/docs/smart-contracts/overview)
- Privacy impact assessment for immutable records: `docs/privacy/pia-immutable-records.md`
- Soulbound threat model: `docs/security/soulbound-threat-model.md`
