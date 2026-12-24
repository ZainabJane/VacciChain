# VacciChain Usability Test Plan

**Version:** 1.0  
**Target launch gate:** v1.0 mainnet  
**Sessions required:** ≥ 5 (mix of patients and healthcare workers)  
**Estimated session length:** 45–60 minutes  
**Format:** Moderated, think-aloud, remote or in-person

---

## 0. Data, Consent, and Accessibility (read before recruiting)

### 0.1 Synthetic data only — no real patient records
- All sessions run against the **Stellar Testnet** using **non-production synthetic data**. No real patient records, real vaccination histories, or real personal health information are used at any point.
- Patient wallets are pre-loaded with fabricated records (e.g. "Influenza", "COVID-19") created solely for testing. Participants must not enter their own or anyone else's real health data.
- Issuer wallets are pre-authorized testnet accounts; no mainnet keys or production credentials are ever shared with participants.
- If a participant volunteers real health information during a session, the facilitator does not record it and reminds the participant that only synthetic data is needed.

### 0.2 Consent process
- **Written consent is required before any recording or observation begins.** Send the consent form at least 48 hours before the session and collect a signed copy (electronic signature is acceptable) before the session starts.
- **Recording consent is separate and explicit.** Participants choose whether to consent to screen + audio recording. Declining recording does not exclude them — the facilitator takes written notes instead.
- The consent form states, in plain language:
  - the purpose of the study (improving VacciChain before launch);
  - what is collected (screen recording, audio, facilitator notes, self-reported tech comfort);
  - that **all data is synthetic** and no real patient records are involved;
  - **the right to withdraw at any time**, without giving a reason and without any consequence — including withdrawing consent for recordings already made;
  - how recordings and notes are stored, who can access them, and when they are deleted.
- **Data handling of recordings:** recordings are stored in a restricted-access folder visible only to the research facilitator and the frontend team leads; they are not shared publicly or committed to the repository. Recordings are deleted within 90 days of the findings review, or immediately on request if a participant withdraws. Observation sheets are anonymized (participant IDs only, no names) before consolidation into `docs/usability-findings.md`.
- At the start of each session, the facilitator re-confirms consent verbally on the recording: *"You've signed the consent form — is it still okay if I record your screen and audio? You can ask me to stop at any time."*

### 0.3 Accessibility accommodations
Accessibility is a first-class requirement of this study, not an afterthought. Follow the product accessibility guidance in [`docs/accessibility.md`](./accessibility.md) when preparing materials and running sessions.

- **Screen-reader compatible materials:** the consent form, scenario prompts, and observation sheet are provided as accessible documents (proper heading structure, alt text, no text embedded in images). Scenario prompts are also read aloud by the facilitator.
- **Captions and transcripts:** remote sessions use a platform with live captions enabled; recorded sessions are captioned before review. Participants may request a written transcript.
- **Plain-language prompts:** scenario prompts and consent language are written at a plain-language level and reviewed for jargon before use. Facilitators rephrase on request without changing the task.
- **Flexible scheduling:** offer sessions across multiple time zones and outside standard working hours; allow shorter sessions (split into two 30-minute parts) or breaks on request.
- **Assistive-technology support:** participants may use their own assistive technology (screen reader, magnification, switch access, voice control). The test environment is verified with at least one screen reader (NVDA or VoiceOver) and keyboard-only navigation before the first session, and any accessibility barrier encountered is logged as a finding with severity.
- **Environment accommodations:** quiet space, camera-optional participation, and the option to have a support person present.
- **Recruitment:** the screener explicitly invites participants who use assistive technology; accessibility needs are asked for at scheduling time and accommodated without requiring disclosure of a diagnosis.

---

## 1. Goals

1. Identify friction in the wallet connection and SEP-10 auth flow for first-time users.
2. Assess whether patients can independently locate and understand their vaccination records.
3. Assess whether healthcare workers can issue a vaccination record without assistance.
4. Assess whether third-party verifiers (employers, border agents) can verify a wallet without guidance.
5. Surface any terminology, error message, or layout issues before mainnet launch.

---

## 2. Participant Profiles

Recruit at least 5 participants across two profiles. Aim for 3 patients and 2 healthcare workers minimum.

### Profile A — Patient (3+)
- Owns a smartphone or laptop
- Has used at least one mobile app in the past month
- No prior blockchain or crypto experience required
- Represents the general public who will receive vaccination records

### Profile B — Healthcare Worker / Issuer (2+)
- Works in a clinical or administrative healthcare role
- Comfortable using web-based forms (e.g. patient management systems)
- No prior blockchain experience required
- Will be given a pre-authorized testnet issuer wallet for the session

### Screener questions (use in recruitment)
1. Have you ever received a vaccination in the past 5 years? *(Patient profile)*
2. Do you currently work in a healthcare setting? *(Issuer profile)*
3. Have you ever used a browser extension to log into a website? *(Both — gauges tech comfort)*
4. Have you ever used a cryptocurrency wallet? *(Record for context; not a filter)*

---

## 3. Test Environment

| Item | Detail |
|---|---|
| URL | Testnet demo: `http://localhost:3000` (or live demo URL) |
| Browser | Chrome or Brave with Freighter extension pre-installed |
| Freighter setup | Pre-configured testnet wallet loaded for each participant |
| Patient wallet | Funded testnet account with 0–2 existing vaccination records |
| Issuer wallet | Pre-authorized testnet issuer account |
| Screen recording | Explicit participant consent required (see §0.2); record screen + audio only |
| Facilitator tools | This guide + observation sheet (one per participant) |
| Data | Synthetic testnet data only — no real patient records (see §0.1) |
| Accessibility | Screen-reader check, captions, plain-language prompts (see §0.3 and `docs/accessibility.md`) |

**Before each session:**
- Confirm the signed consent form is on file and re-confirm recording consent verbally.
- Clear browser localStorage (`vaccichain_wallet` key) to simulate a fresh visit.
- Confirm Freighter is set to **Testnet** and the correct account is loaded.
- Have the patient wallet address ready to paste for the issuer scenario.
- Confirm any requested accessibility accommodations are in place (captions on, assistive technology tested, plain-language prompts to hand).

---

## 4. Scenarios and Tasks

Each scenario is given to the participant as a realistic situation, not a step-by-step instruction. Read the scenario prompt aloud. Do not demonstrate the steps.

---

### Scenario 1 — Connect Wallet (Both profiles, ~10 min)

**Prompt:**
> "You've heard that VacciChain stores vaccination records on the blockchain. You've just opened the app for the first time. Please go ahead and connect your wallet so you can use the app."

**Success criteria:**
- Participant reaches the Landing page and clicks "Connect Freighter Wallet"
- Freighter popup appears and participant approves
- SEP-10 signing prompt appears and participant signs
- Participant sees the connected state (truncated address shown)

**Observe:**
- Does the participant notice the "Connect Freighter Wallet" button without prompting?
- Does the participant understand what Freighter is from the page alone?
- Does the participant understand the SEP-10 signing prompt ("What am I signing?")?
- Any hesitation, confusion, or abandonment at the signing step?
- Does the "requiresFreighter" info text help or go unread?

**Failure / recovery:** If participant cannot proceed after 3 minutes, note the point of failure and assist. Do not count as a success.

---

### Scenario 2 — View Vaccination Records (Patient profile, ~10 min)

**Prompt:**
> "Your doctor told you that your COVID-19 vaccination has been recorded on VacciChain. Please find your vaccination records and tell me what information is shown."

**Pre-condition:** Participant is connected (from Scenario 1). Patient wallet has 1–2 existing records.

**Success criteria:**
- Participant navigates to Patient Dashboard
- Records are visible and participant can identify vaccine name, date, and issuer
- Participant can open a record detail modal (if applicable)
- Participant can copy their wallet address using the copy button

**Observe:**
- Does the participant find the navigation to Patient Dashboard without help?
- Is the NFT card layout clear — do they understand what each field means?
- Does the term "token ID" cause confusion?
- Does the empty state ("No vaccination records found") make sense if shown?
- Does the pagination work intuitively if multiple records exist?

---

### Scenario 3 — Issue a Vaccination Record (Issuer profile, ~15 min)

**Prompt:**
> "A patient has just received their flu vaccination at your clinic. Their Stellar wallet address is: `[paste address]`. Please record this vaccination in VacciChain."

**Pre-condition:** Participant is connected with an issuer wallet. Provide the patient address on a sticky note or chat message.

**Success criteria:**
- Participant navigates to Issuer Dashboard
- Participant fills in patient address, vaccine name ("Influenza"), and today's date
- Participant submits the form and sees the confirmation (token ID + Stellar Explorer link)
- No form errors on a valid submission

**Observe:**
- Does the participant understand the "Patient Stellar Address" field? Do they know where to get it?
- Does the `G...` placeholder help or confuse?
- Does the date picker work as expected on their OS/browser?
- Does the participant notice and understand the confirmation message?
- Does the "View on Stellar Explorer" link get clicked? Is it understood?
- What happens if they submit with an invalid address — is the error message clear?

---

### Scenario 4 — Verify a Wallet (Both profiles, ~10 min)

**Prompt:**
> "A job applicant has given you their Stellar wallet address and claims they are vaccinated against COVID-19. Please verify their vaccination status using VacciChain."

**Pre-condition:** Participant does not need to be connected. Provide a wallet address with known records.

**Success criteria:**
- Participant navigates to the Verify page
- Participant enters the wallet address and submits
- Participant correctly reads the verification result (vaccinated / not vaccinated badge)
- Participant can identify which vaccines are on record

**Observe:**
- Does the participant find the Verify page without help?
- Is the input placeholder (`G...` or translated text) sufficient guidance?
- Does the VerificationBadge clearly communicate vaccinated vs. not vaccinated?
- Does the participant trust the result? Do they ask "how do I know this is real?"
- Does the shareable URL (`?wallet=...`) get noticed or used?

---

## 5. Facilitator Script

### Opening (read aloud)
> "Thank you for joining today. We're testing the VacciChain application — we're not testing you. There are no right or wrong answers. Please think out loud as you work through each task: tell me what you're looking at, what you're thinking, and what you expect to happen. I won't be able to answer questions about how to use the app during the tasks, but I'll answer anything after. Do you have any questions before we start?"

### During tasks
- Do not answer "how do I do X?" questions. Respond: *"What would you try?"*
- If the participant is silent for >30 seconds, prompt: *"What are you thinking right now?"*
- If the participant is stuck for >3 minutes, note the failure point and say: *"Let's move on to the next scenario."*
- Note exact quotes — especially confusion, surprise, or frustration.

### After each scenario
Ask:
1. "How did that feel — easy, difficult, or somewhere in between?"
2. "Was anything confusing or unexpected?"
3. "Is there anything you'd expect to see that wasn't there?"

### Closing (5 min)
1. "Overall, what was the most confusing part of the experience?"
2. "What would make you more confident using this app for real vaccination records?"
3. "Is there anything else you'd like to tell us?"

---

## 6. Observation Sheet (one per participant)

Copy this section for each session.

```
Participant ID: ___________   Profile: [ ] Patient  [ ] Healthcare Worker
Date: ___________   Facilitator: ___________   Session length: ___________
Tech comfort (self-reported 1–5): ___   Prior crypto experience: [ ] Yes  [ ] No

SCENARIO 1 — Connect Wallet
  Completed without help: [ ] Yes  [ ] No  [ ] Partial
  Time to complete: ___________
  Point of failure (if any): ___________
  Quotes / observations:


SCENARIO 2 — View Records
  Completed without help: [ ] Yes  [ ] No  [ ] Partial  [ ] N/A (issuer)
  Time to complete: ___________
  Point of failure (if any): ___________
  Quotes / observations:


SCENARIO 3 — Issue Record
  Completed without help: [ ] Yes  [ ] No  [ ] Partial  [ ] N/A (patient)
  Time to complete: ___________
  Point of failure (if any): ___________
  Quotes / observations:


SCENARIO 4 — Verify Wallet
  Completed without help: [ ] Yes  [ ] No  [ ] Partial
  Time to complete: ___________
  Point of failure (if any): ___________
  Quotes / observations:


POST-SESSION NOTES
  Most confusing element: ___________
  Suggested improvements (participant's words): ___________
  Severity ratings (H/M/L) for issues observed:
    Issue 1: ___________  Severity: ___
    Issue 2: ___________  Severity: ___
    Issue 3: ___________  Severity: ___
```

---

## 7. Severity Rating Scale

| Rating | Definition | Action |
|---|---|---|
| **High** | Participant cannot complete the task without facilitator help; or expresses significant distrust of the result | File a GitHub issue before v1.0 launch |
| **Medium** | Participant completes the task but with notable hesitation, confusion, or a workaround | File a GitHub issue; fix before or shortly after launch |
| **Low** | Minor friction, cosmetic issue, or preference | Log in findings doc; address in a future iteration |

---

## 8. After Sessions

1. Consolidate observation sheets into `docs/usability-findings.md`, prioritized by severity (High → Medium → Low).
2. Map every finding to an owned, actionable backlog item: file a GitHub issue for every High-severity finding with label `usability` and milestone `v1.0`, assign an owner, and link the issue back to the finding. Medium and Low findings are logged with an owner and target iteration.
3. Review findings with the frontend team before the mainnet launch gate.
4. Delete recordings within 90 days of the review (or immediately on participant withdrawal) and confirm deletion in the findings doc.
