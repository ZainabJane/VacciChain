# Patient User Guide

Welcome to VacciChain! This guide will help you view and manage your vaccination records on the blockchain.

## Table of Contents

- [Getting Started](#getting-started)
- [Connecting Your Wallet](#connecting-your-wallet)
- [Viewing Your Records](#viewing-your-records)
- [Exporting Your Certificate](#exporting-your-certificate)
- [Sharing Your Status](#sharing-your-status)
- [Correcting or Revoking a Record](#correcting-or-revoking-a-record)
- [Troubleshooting](#troubleshooting)

---

## Getting Started

VacciChain stores your vaccination records as **soulbound NFTs** on the Stellar blockchain. This means:

- ✅ **Your records are yours** — Only you can access them
- ✅ **Tamper-proof** — Records cannot be forged or altered
- ✅ **Portable** — Your records follow you, not tied to any institution
- ✅ **Verifiable** — Anyone can verify your status instantly

### What You'll Need

1. **Freighter Wallet** — A browser extension for managing Stellar assets
   - Download from [freighter.app](https://www.freighter.app/)
   - Available for Chrome, Firefox, Edge, and Brave

2. **A Stellar Account** — Created automatically when you install Freighter

3. **Internet Connection** — To access the VacciChain application

---

## Connecting Your Wallet

### Step 1: Install Freighter

1. Visit [freighter.app](https://www.freighter.app/)
2. Click "Download" and select your browser
3. Follow the installation prompts
4. Create a new wallet or import an existing one
5. **Important**: Save your recovery phrase in a safe place

### Step 2: Switch to Testnet (if applicable)

If you're testing VacciChain on testnet:

1. Open Freighter
2. Click the network selector (top-right)
3. Select "Testnet"
4. Your wallet will now show testnet assets

### Step 3: Connect to VacciChain

1. Visit the VacciChain application
2. Click "Connect Wallet" on the landing page
3. Freighter will prompt you to approve the connection
4. Click "Approve"
5. You'll be redirected to your Patient Dashboard

**Screenshot**: Landing page with "Connect Wallet" button

---

## Viewing Your Records

### Patient Dashboard

Once connected, you'll see your Patient Dashboard with:

- **Your Wallet Address** — Your unique Stellar identifier
- **Vaccination Records** — All your vaccination NFTs
- **Record Details** — Vaccine name, date administered, issuer

### Understanding Your Records

Each vaccination record shows:

| Field | Meaning |
|-------|---------|
| **Vaccine Name** | Type of vaccine (e.g., COVID-19, Influenza) |
| **Date Administered** | When you received the vaccine |
| **Issuer** | Healthcare provider who issued the record |
| **Token ID** | Unique blockchain identifier |

### Example Record

```
Vaccine: COVID-19 (Pfizer-BioNTech)
Date: March 15, 2026
Issuer: City Health Department
Status: ✅ Verified on blockchain
```

**Screenshot**: Patient dashboard showing vaccination records

---

## Exporting Your Certificate

### Generate a Certificate

1. On your Patient Dashboard, click "Export Certificate"
2. Select the vaccination record you want to export
3. Choose format:
   - **PDF** — For printing or email
   - **JSON** — For digital verification
4. Click "Download"

### What's Included

Your certificate contains:

- Your name and wallet address
- Vaccine details (name, date, issuer)
- Blockchain verification link
- QR code for quick verification

### Using Your Certificate

- **Travel**: Show to border agents or airlines
- **Employment**: Provide to employers requiring proof
- **Education**: Submit to schools or universities
- **Healthcare**: Share with medical providers

**Screenshot**: Export certificate dialog

---

## Sharing Your Status

### Public Verification Link

You can share a link that allows others to verify your vaccination status:

1. On your Patient Dashboard, click "Share Status"
2. Copy the verification link
3. Share via email, messaging, or QR code
4. Others can verify your status without accessing your full records

### What Others Can See

When someone verifies your status, they see:

- ✅ Whether you are vaccinated
- ✅ Number of vaccination records
- ✅ Vaccine names and dates (if you allow)
- ❌ Your wallet address (hidden)
- ❌ Your personal information

### Privacy Controls

1. Click "Privacy Settings"
2. Choose what information to share:
   - [ ] Show vaccine names
   - [ ] Show dates
   - [ ] Show issuer information
3. Click "Save"

**Screenshot**: Share status dialog with privacy options

---

## Correcting or Revoking a Record

Mistakes happen — a wrong date, a misspelled name, a vaccine recorded twice, or a record that should never have been issued. VacciChain has an accountable workflow for fixing these, but it works differently from editing a normal database entry.

### What Can and Cannot Be Changed

Vaccination records are **soulbound NFTs on the Stellar blockchain**. Once a record is issued and confirmed on-chain, it is **immutable**:

- ❌ **Records cannot be edited or deleted.** The original record stays on the blockchain permanently, exactly as it was issued.
- ✅ **Records can be revoked.** The issuer can mark a record as revoked, so verifiers see it as no longer valid.
- ✅ **Records can be superseded.** The issuer can issue a new, corrected record that replaces the old one. Verifiers see the new record as current and the old one as superseded.

In practice, a correction is always a **new record** plus a **revocation or supersession marker** on the old one. Nothing is erased — the full history remains visible for audit.

### Who Does What

| Role | Who | Responsibility |
|------|-----|----------------|
| **Requester** | You (the patient), or a healthcare provider acting on your behalf | Reports the problem and requests a correction or revocation |
| **Approver** | The **issuing organization** that originally issued the record (e.g., the clinic or health department) | Reviews the request, confirms the facts, and decides whether to approve |
| **Executor** | The issuing organization's authorized issuer account | Submits the on-chain revocation and/or issues the replacement record |

VacciChain itself does **not** approve or execute corrections. Only the organization that issued the original record can revoke or supersede it. If the issuer no longer exists or is unresponsive, see "If the Issuer Cannot Help" below.

### How to Request a Correction or Revocation

1. On your Patient Dashboard, open the record you believe is incorrect.
2. Click **"Request Correction"** (or **"Request Revocation"** if the record should not exist at all).
3. Choose the reason:
   - **Incorrect details** — wrong name, date, vaccine type, or dose number
   - **Duplicate record** — the same vaccination was recorded more than once
   - **Issued in error** — you never received this vaccination, or it was recorded for the wrong person
   - **Other** — describe the problem
4. Add any supporting details (for example, the correct date or a photo of your vaccination card).
5. Submit. The request is sent to the issuing organization and appears in your dashboard under **"My Requests"** with status **Pending**.

You can also ask your healthcare provider to start the request on your behalf, or contact the issuer directly using the contact details shown on the record.

### What Happens Next

1. **Review** — The issuing organization reviews your request. They may contact you for clarification.
2. **Decision** — The issuer approves or declines the request. You are notified either way, and a decline includes a reason.
3. **Execution** — If approved, the issuer's authorized account:
   - revokes the incorrect record on-chain, and/or
   - issues a corrected replacement record linked to the original.
4. **Confirmation** — Your dashboard updates to show the record as **Revoked** or **Superseded**, with a link to the replacement record if one was issued.

Typical turnaround depends on the issuing organization; VacciChain does not set or guarantee a deadline.

### What the Audit Trail Shows

Every step is recorded and visible to you and to verifiers:

- **Who requested** the change and when
- **Who approved or declined** it and when
- **Who executed** the on-chain revocation or replacement, and the transaction ID
- **The link** between the original record and its replacement
- **The original record itself**, unchanged and still verifiable

This means a correction never hides the past. Anyone verifying your status can see that a record was superseded or revoked, by whom, and when — which protects you as much as it protects verifiers.

### If the Issuer Cannot Help

If the issuing organization has closed, merged, or does not respond:

- Contact VacciChain support at support@vaccichain.example.com with the record's Token ID and a description of the problem.
- Support can help you reach the right organization or escalate, but **cannot** revoke or edit a record on an issuer's behalf.
- As a last resort, a new record from a current healthcare provider can be issued alongside the old one. The old record will remain on-chain, but verifiers will see the newer record as current.

### Limits to Be Aware Of

- **Immutability is intentional.** No one — not VacciChain, not the issuer, not you — can erase an on-chain record. Plan for corrections to appear as an added revocation or replacement, not a deletion.
- **Revocation is not deletion.** A revoked record still exists and still shows its history.
- **Only the issuer can act.** If you believe a record is wrong, the fastest path is usually to contact the issuing provider directly.
- **Verifiers may see history.** Sharing a status link may reveal that a record was revoked or superseded, depending on your privacy settings.

---

## Troubleshooting

### "Wallet Not Connected"

**Problem**: The app says your wallet is not connected.

**Solution**:
1. Check that Freighter is installed and open
2. Verify you're on the correct network (Testnet or Mainnet)
3. Click "Connect Wallet" again
4. Approve the connection in Freighter

### "No Records Found"

**Problem**: You don't see any vaccination records.

**Solution**:
1. Verify you're using the correct wallet address
2. Check that you're on the correct network
3. Wait a few moments for records to load
4. Refresh the page
5. Contact your healthcare provider to issue a record

### "Transaction Failed"

**Problem**: An action (like exporting) failed.

**Solution**:
1. Check your internet connection
2. Verify you have sufficient Stellar balance (minimum 1 XLM)
3. Try again in a few moments
4. If the problem persists, contact support

### "Freighter Not Responding"

**Problem**: Freighter is not responding to connection requests.

**Solution**:
1. Close and reopen Freighter
2. Restart your browser
3. Reinstall Freighter if the problem persists
4. Check [Freighter support](https://www.freighter.app/support)

### "Certificate Export Not Working"

**Problem**: You cannot export your certificate.

**Solution**:
1. Ensure you have at least one vaccination record
2. Check that your browser allows downloads
3. Try a different browser
4. Contact support if the problem persists

---

## Security Tips

### Protect Your Wallet

- ✅ **Never share your recovery phrase** — Anyone with it can access your wallet
- ✅ **Use a strong password** — At least 12 characters with mixed case and numbers
- ✅ **Keep Freighter updated** — Enable automatic updates
- ✅ **Verify URLs** — Always check you're on the official VacciChain site

### Verify Records

- ✅ **Check the issuer** — Ensure records come from trusted healthcare providers
- ✅ **Verify dates** — Confirm vaccination dates match your records
- ✅ **Use blockchain verification** — Click the verification link to confirm on-chain

---

## Frequently Asked Questions

**Q: Is my data private?**  
A: Yes. Your records are encrypted and only accessible with your wallet. VacciChain cannot access your data.

**Q: Can I lose my records?**  
A: No. Records are stored on the Stellar blockchain permanently. As long as you have access to your wallet, you have access to your records.

**Q: What if I lose my wallet?**  
A: If you have your recovery phrase, you can restore your wallet on any device. Without it, your records are inaccessible.

**Q: Can I delete my records?**  
A: No. Records are permanent on the blockchain and cannot be edited or deleted. However, you can request a correction or revocation from the issuing healthcare provider — see [Correcting or Revoking a Record](#correcting-or-revoking-a-record). A correction is issued as a new record that supersedes the old one, and the old record is marked revoked or superseded.

**Q: Who can approve a correction to my record?**  
A: Only the organization that issued the original record. You (or a provider acting for you) request the change; the issuer reviews and approves it; the issuer's authorized account executes the revocation or replacement on-chain. VacciChain cannot approve or execute corrections on an issuer's behalf.

**Q: Will anyone know a record was corrected?**  
A: Yes. Every request, approval, and on-chain action is recorded in an audit trail, and the original record remains visible as revoked or superseded. This is by design — it keeps corrections accountable and prevents silent changes.

**Q: How much does this cost?**  
A: VacciChain is free. You only pay minimal Stellar network fees (typically <$0.01).

**Q: Can I use this on mobile?**  
A: Yes, if your mobile browser supports Freighter (iOS Safari, Android Chrome).

---

## Getting Help

- **Email**: support@vaccichain.example.com
- **Discord**: [Join our community](https://discord.gg/vaccichain)
- **GitHub Issues**: [Report a bug](https://github.com/dev-fatima-24/VacciChain/issues)

---

## Next Steps

- [View the Issuer Guide](./user-guide-issuer.md) if you're a healthcare provider
- [Read the Correction & Revocation Policy](./correction-revocation-policy.md) for the full roles and approval rules
- [Learn about Stellar](https://developers.stellar.org/learn) for technical details
- [Verify someone's status](../README.md#verification) using the public verification endpoint
