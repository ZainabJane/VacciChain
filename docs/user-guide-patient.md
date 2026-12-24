# Patient User Guide

Welcome to VacciChain! This guide will help you view and manage your vaccination records on the blockchain.

## Table of Contents

- [Getting Started](#getting-started)
- [Connecting Your Wallet](#connecting-your-wallet)
- [Viewing Your Records](#viewing-your-records)
- [Exporting Your Certificate](#exporting-your-certificate)
- [Downloading Your Patient Data](#downloading-your-patient-data)
- [Sharing Your Status](#sharing-your-status)
- [What Is Public and What Is Private](#what-is-public-and-what-is-private)
- [Consent: Granting, Updating, and Revoking](#consent-granting-updating-and-revoking)
- [Lost or Compromised Wallet](#lost-or-compromised-wallet)
- [Supported Browsers and Wallets](#supported-browsers-and-wallets)
- [Lost Wallet & Account Recovery](#lost-wallet--account-recovery)
- [Troubleshooting](#troubleshooting)

---

## Getting Started

VacciChain stores your vaccination records as **soulbound NFTs** on the Stellar blockchain. This means:

- ✅ **Non-transferable** — Records are bound to your wallet address and cannot be transferred to another wallet
- ✅ **Immutable once issued** — A record cannot be edited or deleted after it is written on-chain; corrections require the issuer to revoke the record and issue a new one
- ✅ **Portable** — Your records are not tied to any one institution's database
- ✅ **Verifiable** — Anyone you share your wallet address with can check the record on-chain

### Important Limitations

Please read this before relying on VacciChain:

- **On-chain data is public and pseudonymous.** Your wallet address, the vaccine name, the date, and the issuer are visible to anyone who knows your wallet address. They are not encrypted and not hidden.
- **"Only you can access them" is not accurate.** Only you can *control* the wallet, but the record data itself is readable by anyone with your address.
- **A blockchain record proves that a record was issued and has not changed since.** It does not by itself prove that the vaccination happened, or that the issuer was authorised. Check the issuer's credentials separately.
- **VacciChain is not a certified or accredited system.** It does not hold any regulatory approval, certification, or compliance attestation, and nothing in this guide should be read as a claim of one. Do not assume a VacciChain record satisfies any legal, travel, employment, or health requirement — check with the relevant authority.
- **This guide is not legal or medical advice.**
=======

### What You'll Need

1. **Freighter Wallet** — A browser extension for managing Stellar assets
   - Download from [freighter.app](https://www.freighter.app/)
   - Available for Chrome, Firefox, Edge, and Brave

2. **A Stellar Account** — Created automatically when you install Freighter

3. **Internet Connection** — To access the VacciChain application

4. **A Supported Browser and Freighter Version** — See [Supported Browsers and Wallets](#supported-browsers-and-wallets) below

### Supported Browsers and Freighter Versions

VacciChain works best with the following minimum versions. Older versions may connect but can fail during signing or record loading.

| Browser | Minimum Version | Notes |
|---------|-----------------|-------|
| Chrome | 110+ | Recommended |
| Firefox | 110+ | |
| Edge | 110+ | |
| Brave | 1.48+ | Chromium 110+ required |

| Freighter | Minimum Version | Notes |
|-----------|-----------------|-------|
| Freighter extension | 2.0.0+ | Required for Testnet/Mainnet switching and transaction signing |

**Tested critical wallet flows** (verified against the versions above):

- Connecting a wallet and approving the connection prompt
- Viewing vaccination records for the connected address
- Exporting a certificate (PDF and JSON)
- Sharing a public verification link
- Signing a transaction (e.g., record revocation request)

**Network settings**: VacciChain defaults to **Testnet** for staging deployments and **Mainnet** for production. The network selected in Freighter must match the network the app is configured for; signing is blocked until they match.

**Fallback behavior for unsupported clients**: If your browser or Freighter version is below the minimum, the app shows a compatibility warning and disables wallet actions (connect, sign, export). You can still browse the public verification pages. Update your browser or Freighter to restore full functionality.

For the full compatibility matrix, including issuer and verifier flows, see [Compatibility Matrix](./compatibility.md).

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

## Downloading Your Patient Data

The **Export My Data** feature gives you a portable copy of your own records in a documented, machine-readable format. It is separate from the certificate export above: a certificate is a single proof document, while a data export contains everything VacciChain holds for the wallet you are currently connected with.

### What the Export Contains

The export is scoped to the connected wallet only. It never includes records belonging to other patients, issuer-side notes, or any data you have not authorized VacciChain to read.

| Section | Contents |
|---------|----------|
| `exportMetadata` | Schema version, export timestamp, and the wallet address the export was generated for |
| `patient` | Your wallet address and any profile fields you have chosen to share |
| `vaccinationRecords` | One entry per vaccination NFT: vaccine name, date administered, issuer, token ID, and on-chain verification link |
| `status` | Per-record fetch outcome (`ok`, `unavailable`, or `partial`) so you can tell what is complete |

### Export Schema and Version

Exports are JSON documents identified by a schema version so that tools and clinicians can parse them reliably:

```json
{
  "exportMetadata": {
    "schema": "vaccichain.patient-export",
    "schemaVersion": "1.0",
    "exportedAt": "2026-03-15T12:00:00Z",
    "walletAddress": "G...",
    "recordCount": 2,
    "complete": true
  },
  "patient": {
    "walletAddress": "G..."
  },
  "vaccinationRecords": [
    {
      "tokenId": "1234",
      "vaccineName": "COVID-19 (Pfizer-BioNTech)",
      "dateAdministered": "2026-03-15",
      "issuer": "City Health Department",
      "verificationUrl": "https://vaccichain.example.com/verify/1234",
      "fetchStatus": "ok"
    }
  ]
}
```

- `schema` is always `vaccichain.patient-export`.
- `schemaVersion` follows semantic versioning. The current version is `1.0`; a new major version is only issued if existing fields change meaning or are removed.
- `complete` is `true` only when every record for your wallet was retrieved successfully.

### How to Request an Export

1. Connect your wallet and open your **Patient Dashboard**.
2. Click **Export My Data**.
3. Review the summary dialog, which lists how many records will be included and the schema version.
4. Confirm the export by clicking **Confirm Export**. Nothing is downloaded until you confirm.
5. Your browser downloads a file named `vaccichain-export-<wallet>-<timestamp>.json`.

The confirmation step is deliberate: it makes the intent to copy your records explicit, and it is the only point at which data leaves the application. Closing or dismissing the dialog cancels the export and downloads nothing.

### Empty, Partial, and Unavailable Data

VacciChain handles incomplete data conservatively rather than failing silently:

- **No records** — If your wallet has no vaccination records, the export still succeeds and produces a valid document with `recordCount: 0`, an empty `vaccinationRecords` array, and `complete: true`. You are told the export is empty before confirming.
- **Partial data** — If some records could not be retrieved (for example, a network timeout), the export includes the records that were fetched, marks the missing entries with `fetchStatus: "unavailable"`, and sets `complete: false`. The confirmation dialog warns you that the export is incomplete.
- **Unavailable data** — If the record service cannot be reached at all, no file is generated. You see an error explaining that the export is unavailable and can retry later. VacciChain never writes a file that looks complete but is missing your records.

### Privacy Notes

- The export is generated in your browser from data tied to your connected wallet.
- Treat the downloaded file as sensitive: it contains your wallet address and vaccination history.
- Store it somewhere you control, and delete copies you no longer need.

**Screenshot**: Export My Data confirmation dialog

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

- ✅ Your wallet address — this is public on-chain and cannot be hidden
- ✅ Whether you have vaccination records
- ✅ Number of vaccination records
- ✅ Vaccine names, dates, and issuer — these are stored on-chain and are readable by anyone with your wallet address
- ❌ Your legal name or other personal details you have not added to the record

**Note:** The privacy settings below control what the VacciChain app *displays* in a shared view. They do **not** hide or encrypt anything on the blockchain. Anyone who looks up your wallet address on a block explorer can still see the on-chain record fields.

### Privacy Controls

1. Click "Privacy Settings"
2. Choose what the shared status view displays:
   - [ ] Show vaccine names
   - [ ] Show dates
   - [ ] Show issuer information
3. Click "Save"

These toggles only affect the app's shared view. They are not a guarantee of confidentiality for on-chain data.

**Screenshot**: Share status dialog with privacy options

---

## What Is Public and What Is Private

VacciChain keeps two kinds of information in two different places. Understanding the difference helps you decide what to share.

### Stored on the blockchain (public)

These items are written to the Stellar blockchain and can be read by anyone who knows where to look:

- Your **wallet address** (a public identifier, like an account number)
- The **token ID** of each vaccination record
- The **vaccine name**, **date administered**, and **issuer** attached to each record
- The fact that a record exists and whether it has been **revoked** by the issuer

Blockchain data is permanent and cannot be edited or deleted. Treat your wallet address as public information.

### Stored off-chain (private)

These items are kept in VacciChain's off-chain database and are only returned to you when you are signed in with your wallet:

- Your **name** and contact details
- Your **consent settings** (what you have chosen to share)
- **Verification links** you have generated and their access history
- Any **notes or metadata** your healthcare provider added that are not part of the on-chain record

Off-chain data is not written to the blockchain and is not visible to the public. It is protected by access controls and is only shared according to the consent choices described below. For full details, see the [Privacy Policy](./privacy-policy.md).

### What a verifier sees

When someone opens a verification link you shared, they see only what your consent settings allow. By default, a verifier sees that a valid record exists and the vaccine name and date. Your name, contact details, and wallet address are not shown unless you explicitly enable them.

---

## Consent: Granting, Updating, and Revoking

Consent controls who can see your off-chain details and which fields a verification link reveals. You manage it from **Privacy Settings** on your Patient Dashboard.

### Granting consent

1. Open **Privacy Settings**
2. Choose the fields you want to share (for example, vaccine names, dates, issuer information)
3. Optionally set an expiry for the consent
4. Click **Save**

Your consent is recorded off-chain and takes effect immediately for any verification link you create or open after saving.

### Updating consent

1. Open **Privacy Settings**
2. Change your selections
3. Click **Save**

Updates apply to verification links you generate after the change. Links that were already shared keep the settings that were active when they were created until they expire or you revoke them. To apply new settings to an existing link, revoke the old link and create a new one.

### Revoking consent

1. Open **Privacy Settings**
2. Turn off the fields you no longer want to share, or click **Revoke** on a specific verification link
3. Click **Save**

Revocation takes effect immediately for new verification requests. A verifier who already downloaded or screenshotted information before you revoked it will still have that copy — revocation cannot reach back in time.

### What consent cannot change

- **On-chain records cannot be deleted.** Revoking consent hides off-chain details and stops new verification links from working, but the vaccination record itself (token ID, vaccine name, date, issuer) remains on the blockchain permanently.
- **Revocation is not deletion.** If you believe a record was issued in error, ask the issuing healthcare provider to revoke it on-chain. A revoked record is marked as revoked but is still visible as a historical entry.
- **Consent does not affect the issuer's records.** Your healthcare provider keeps its own medical records under its own policies.

---

## Lost or Compromised Wallet

Your wallet is the key to your records. How you recover depends on whether you still have your recovery phrase.

### If you lost access to your device but have your recovery phrase

1. Install Freighter on a new device or browser
2. Choose **Import existing wallet**
3. Enter your 12- or 24-word recovery phrase
4. Set a new password
5. Connect to VacciChain — your records will appear automatically because they are tied to your wallet address, not your device

Your consent settings and verification links are stored off-chain against your wallet address, so they are restored when you reconnect with the same wallet.

### If you lost your recovery phrase

VacciChain cannot recover your recovery phrase, reset it, or access your wallet on your behalf. There is no "forgot password" for a blockchain wallet.

- If you still have access to the wallet on another device or browser, immediately move your records' control to a new wallet (see below) and stop using the old one.
- If you have no access at all, the records remain on the blockchain but you cannot sign in to view or share them. Contact your healthcare provider — they can issue new records to a new wallet address you control.

### If you think your wallet is compromised

1. **Create a new wallet** in Freighter and save its recovery phrase somewhere safe and offline
2. **Do not reuse the old recovery phrase** — anyone who has it can still use the old wallet
3. **Contact your healthcare provider** and ask them to issue your records to your new wallet address
4. **Revoke any verification links** you shared from the old wallet, if you can still sign in to it
5. **Review your consent settings** on the new wallet and grant only what you need

### What VacciChain can and cannot do

- ✅ We can help you understand what is on-chain and what is off-chain
- ✅ We can guide you through contacting your issuer to reissue records
- ❌ We cannot recover, reset, or transfer a wallet for you
- ❌ We cannot delete on-chain records or move them to a different wallet address
- ❌ We cannot see your recovery phrase or private keys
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

### "Freighter Extension Not Detected" or "Unsupported Browser"

**Problem**: The app cannot find Freighter, or shows a compatibility warning saying your browser is unsupported.

**Solution**:
1. Confirm Freighter is installed and enabled in your browser's extensions page
2. Check your browser version against the [Supported Browsers and Wallets](#supported-browsers-and-wallets) table and update if needed
3. If you use a private/incognito window, open VacciChain in a normal window — extensions are often disabled there
4. Make sure you are not using a browser that Freighter does not support (e.g., older Safari or mobile browsers without extension support)
5. Reload the VacciChain page after enabling Freighter
6. If the warning persists, try a supported browser from the compatibility matrix

### "Outdated Freighter Version"

**Problem**: The app warns that your Freighter version is below the minimum supported version, or signing fails unexpectedly.

**Solution**:
1. Open your browser's extensions page and check for a Freighter update, or visit [freighter.app](https://www.freighter.app/) to reinstall the latest version
2. After updating, close and reopen your browser
3. Reconnect your wallet on VacciChain
4. If the warning remains, compare your version against the [Compatibility Matrix](./compatibility.md)

### "Network Mismatch"

**Problem**: The app says your wallet is on a different network than VacciChain, or signing is blocked.

**Solution**:
1. Check the network shown in the app (Testnet or Mainnet) — it is displayed near the connect button and in the dashboard header
2. Open Freighter and click the network selector (top-right)
3. Select the same network the app is using (e.g., "Testnet" for staging, "Public" for Mainnet)
4. Return to VacciChain and refresh the page
5. Reconnect your wallet if prompted
6. **Note**: Signing and other wallet actions are blocked until the wallet network and app network match — this is a safety feature to prevent transactions on the wrong network
7. If the networks still do not match, confirm with your administrator which network this deployment uses

### "Certificate Export Not Working"

**Problem**: You cannot export your certificate.

**Solution**:
1. Ensure you have at least one vaccination record
2. Check that your browser allows downloads
3. Try a different browser
4. Contact support if the problem persists

### "Data Export Is Incomplete or Unavailable"

**Problem**: Your downloaded data export is missing records, or the export could not be generated.

**Solution**:
1. Check your internet connection and that you're on the correct network
2. If the export shows `complete: false`, wait a moment and export again
3. If the export is unavailable, retry later — no file is produced until all records can be read
4. Confirm you are connected with the wallet whose records you expect to see
5. Contact support if the problem persists

---

## Security Tips

### Protect Your Wallet

- ✅ **Never share your recovery phrase** — Anyone with it can access your wallet
- ✅ **Use a strong password** — At least 12 characters with mixed case and numbers
- ✅ **Keep Freighter updated** — Enable automatic updates
- ✅ **Verify URLs** — Always check you're on the official VacciChain site

### Verify Records

- ✅ **Check the issuer** — Ensure records come from trusted healthcare providers; an on-chain record does not prove the issuer is authorised
- ✅ **Verify dates** — Confirm vaccination dates match your records
- ✅ **Use blockchain verification** — Click the verification link to confirm the record exists on-chain and has not been altered since it was issued
- ⚠️ **Understand the limit** — On-chain verification confirms a record was issued and is unchanged. It does not confirm the vaccination itself occurred, and it is not a regulatory or certification mark

---

## Frequently Asked Questions

**Q: Is my data private?**  
A: Partly. The vaccination record itself (token ID, vaccine name, date, issuer) is public on the blockchain. Your name, contact details, consent settings, and verification links are stored off-chain and are only shared according to your consent choices. See [What Is Public and What Is Private](#what-is-public-and-what-is-private) and the [Privacy Policy](./privacy-policy.md).

**Q: Can I lose my records?**  
A: The on-chain record stays on the Stellar blockchain permanently. You can view and share it as long as you can sign in with the wallet that holds it.

**Q: What if I lose my wallet?**  
A: If you have your recovery phrase, you can restore your wallet on any device and your records will reappear. Without the recovery phrase, VacciChain cannot recover the wallet — ask your healthcare provider to issue new records to a new wallet. See [Lost or Compromised Wallet](#lost-or-compromised-wallet).

**Q: Can I delete my records?**  
A: No. Records are permanent on the blockchain and cannot be deleted. You can revoke consent to stop sharing off-chain details, and you can ask the issuing healthcare provider to revoke the record on-chain.
A: Your records are not lost — they stay on the blockchain. If you still have your recovery phrase, restore your wallet in Freighter and you'll regain access immediately. If you've lost the recovery phrase, you can request account recovery through our identity-proofing process (see [Lost Wallet & Account Recovery](#lost-wallet--account-recovery)). Recovery restores access to your account only; it cannot transfer, edit, or delete your immutable chain records. If a record itself is wrong, contact the issuing healthcare provider to request revocation or re-issue.

**Q: Can I delete my records?**  
A: No. Records are permanent on the blockchain and cannot be edited or deleted — not by you, not by VacciChain. However, you can request revocation (and a corrected re-issue) from the issuing healthcare provider. See [Record Disputes](#record-disputes).

**Q: Can I get a copy of my own data?**  
A: Yes. Use **Export My Data** on your Patient Dashboard to download a versioned JSON copy of your records. You must confirm the export before anything is downloaded, and the file only ever contains data for the wallet you are connected with.
A: Partly. Your records are stored on a public blockchain and are pseudonymous rather than private: anyone who knows your wallet address can read the vaccine name, date, and issuer. Your legal name is not stored on-chain unless you or your issuer add it. The app's privacy toggles only change what a shared view displays — they do not hide on-chain data.

**Q: Can I lose my records?**  
A: Records remain on the Stellar blockchain, but you need access to your wallet to view or share them through VacciChain. If you lose access to your wallet, you may not be able to use the app to present your records.

**Q: What if I lose my wallet?**  
A: If you have your recovery phrase, you can restore your wallet on any device. Without it, you cannot control the wallet or use VacciChain to share your records.

**Q: Can I delete my records?**  
A: No. Records written on-chain cannot be deleted. You can ask the issuing healthcare provider to revoke the record, which marks it as revoked on-chain; the original entry remains visible.

**Q: How much does this cost?**  
A: VacciChain is free. You only pay minimal Stellar network fees (typically <$0.01).

**Q: Can I use this on mobile?**  
A: Yes, if your mobile browser supports Freighter (iOS Safari, Android Chrome). See the [Compatibility Matrix](./compatibility.md) for tested mobile browsers.

**Q: Which browsers and Freighter versions are supported?**  
A: See [Supported Browsers and Wallets](#supported-browsers-and-wallets) above and the full [Compatibility Matrix](./compatibility.md).

---

## Getting Help

- **Email**: support@vaccichain.example.com
- **Discord**: [Join our community](https://discord.gg/vaccichain)
- **GitHub Issues**: [Report a bug](https://github.com/dev-fatima-24/VacciChain/issues)

For questions about whether a VacciChain record is accepted for travel, employment, education, or healthcare purposes, contact the relevant authority or your healthcare provider. VacciChain does not claim certification, accreditation, or regulatory compliance.

---

## Next Steps

- [View the Issuer Guide](./user-guide-issuer.md) if you're a healthcare provider
- [Read the Privacy Policy](./privacy-policy.md) for how data is stored and shared
- [Check the Compatibility Matrix](./compatibility.md) for supported browsers and wallet versions
- [Learn about Stellar](https://developers.stellar.org/learn) for technical details
- [Verify someone's status](../README.md#verification) using the public verification endpoint
