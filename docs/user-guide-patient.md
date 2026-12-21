# Patient User Guide

Welcome to VacciChain! This guide will help you view and manage your vaccination records on the blockchain.

## Table of Contents

- [Getting Started](#getting-started)
- [Connecting Your Wallet](#connecting-your-wallet)
- [Viewing Your Records](#viewing-your-records)
- [Exporting Your Certificate](#exporting-your-certificate)
- [Sharing Your Status](#sharing-your-status)
- [Lost Wallet & Account Recovery](#lost-wallet--account-recovery)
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

## Lost Wallet & Account Recovery

Losing access to your wallet does **not** mean losing your vaccination records. This section explains how VacciChain handles lost-wallet recovery, what it can and cannot do, and how to escalate if a record itself is wrong.

### What Recovery Is — and Is Not

VacciChain separates **account access** from **chain records**. These are two different things:

| | What it means |
|---|---|
| **Wallet / account recovery** | Restores *your ability to sign in and view* your records by linking your identity to a new wallet address. |
| **Chain records** | The soulbound NFTs issued by your healthcare provider. These are **immutable** — they cannot be transferred, edited, or deleted by you, by VacciChain, or by anyone else. |

**Recovery does not:**

- ❌ Transfer your vaccination NFTs to a new wallet address
- ❌ Edit, correct, or overwrite any record on the blockchain
- ❌ Delete records or erase your vaccination history
- ❌ Change who issued a record or when it was issued

**Recovery does:**

- ✅ Re-establish your access to the Patient Dashboard and your records
- ✅ Let you export certificates and share your status again
- ✅ Require you to prove your identity before access is granted

> **Important:** Because records are permanent on-chain, recovery is about *regaining access to view them*, not about moving or changing them. If a record's content is wrong, see [Record Disputes](#record-disputes) below.

### Before You Start

Recovery is only possible if you can complete identity proofing. Have the following ready:

1. **Your recovery phrase** (if you still have it) — this is the fastest path. Restoring your wallet from your recovery phrase in Freighter requires no identity proofing at all.
2. **A government-issued photo ID** — for the identity-proofing path when your recovery phrase is lost.
3. **Access to the email address or phone number** on file with your healthcare provider or VacciChain account.
4. **Your old wallet address** (public key), if you know it — it helps us locate your records.

### Supported Identity Proofing Process

If you have lost your recovery phrase, VacciChain uses an approved identity-proofing process before granting recovery. All steps must be completed; partial proofing is not sufficient.

1. **Start a recovery request** — Contact support (see [Getting Help](#getting-help)) and state that you have lost access to your wallet. You will receive a case reference number.
2. **Verify contact details** — Confirm the email address and/or phone number associated with your account by responding to a one-time code sent to that contact.
3. **Submit identity documents** — Provide a government-issued photo ID through the secure upload link in your case. Documents are used only for this verification and are handled under our privacy policy.
4. **Match against issuer records** — VacciChain confirms with the issuing healthcare provider that the identity you presented matches the patient named on the vaccination records.
5. **Approval and linking** — Once proofing is approved, VacciChain links your verified identity to a **new wallet address that you control**. You will be guided to connect that wallet in Freighter.
6. **Confirmation** — You receive a confirmation notice at your verified contact address. If you did not request recovery, report it immediately using the same contact channels.

**Timeline:** Identity proofing typically takes several business days, depending on how quickly your issuer responds. You will be kept updated at each stage.

### What Happens After Recovery

- You can connect your new wallet and view your existing records in the Patient Dashboard.
- Your records remain at their original on-chain location and keep their original issuer and dates.
- Your old wallet address is **not** deleted and its records are **not** moved. If you later regain access to the old wallet, both wallets may be able to view the same records.
- Sharing links and exported certificates you created before recovery continue to work as before.

### Record Disputes

Recovery cannot fix a record that is wrong, missing, or should no longer be shown. Those are **record disputes**, and they follow a different path:

1. **Contact the issuing healthcare provider** — The issuer is the only party that can revoke or re-issue a record. VacciChain cannot alter records on your behalf.
2. **Request revocation or re-issue** — Ask the issuer to revoke an incorrect record and/or issue a corrected one to your wallet address.
3. **Escalate to VacciChain support** — If the issuer is unresponsive or you believe a record was issued fraudulently, contact support with your case reference and the record's Token ID. We can help you reach the issuer and flag the record for review, but we cannot edit or delete it.

> **Note:** Revoked records remain visible on-chain as revoked; they are not erased. This is by design — it preserves the integrity of the vaccination history.

### If You Suspect Unauthorized Recovery

If someone else attempts to recover access to your account, or you receive a recovery notice you did not request:

1. **Do not approve** any wallet connection or recovery confirmation you did not initiate.
2. **Contact support immediately** using the channels in [Getting Help](#getting-help) and quote your case reference if you have one.
3. **Change the password** on your email account and any account tied to your VacciChain profile.
4. **Report the incident** so we can freeze the recovery request and review the proofing steps taken.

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
A: Your records are not lost — they stay on the blockchain. If you still have your recovery phrase, restore your wallet in Freighter and you'll regain access immediately. If you've lost the recovery phrase, you can request account recovery through our identity-proofing process (see [Lost Wallet & Account Recovery](#lost-wallet--account-recovery)). Recovery restores access to your account only; it cannot transfer, edit, or delete your immutable chain records. If a record itself is wrong, contact the issuing healthcare provider to request revocation or re-issue.

**Q: Can I delete my records?**  
A: No. Records are permanent on the blockchain and cannot be edited or deleted — not by you, not by VacciChain. However, you can request revocation (and a corrected re-issue) from the issuing healthcare provider. See [Record Disputes](#record-disputes).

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
- [Learn about Stellar](https://developers.stellar.org/learn) for technical details
- [Verify someone's status](../README.md#verification) using the public verification endpoint
