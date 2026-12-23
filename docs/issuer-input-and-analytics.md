# Issuer input and product analytics

## Confirmation format

The English and French form uses the browser's local date picker. The request
uses a real Gregorian YYYY-MM-DD date through today (UTC), without a time or
offset. The API route converts this date to UTC midnight for issuance. The
confirmation dialog displays the submitted calendar day and normalized fields.

- Use a 56-character uppercase Stellar public address beginning with G.
  Outer spaces are removed. The server validates the public key.
- Names require a Unicode letter. Letters, combining marks, decimal digits,
  spaces and the punctuation . , ' ’ ( ) / + - are supported. Controls,
  invisible formatting marks, markup and line breaks are rejected. The form
  applies NFC, collapses whitespace, lowercases and checks a maximum of 256
  UTF-16 units. Check the displayed spelling before confirming.
- Use ASCII integers from 1 to 4294967295 for dose and series. Dose defaults
  to 1 and cannot exceed the supplied series size. Leading zeroes are removed.

Use the existing issuance audit trail and the [restricted correction case](support.md)
for traceability. Keep original clinical evidence in the issuer's authorized
system. The counters below must never hold record contents.

## Privacy review and measurement

| Counter | Purpose |
| --- | --- |
| issuer.review | Count validated forms reaching confirmation |
| issuer.cancel | Count reviews abandoned explicitly |
| issuer.submit | Count confirmed submission attempts |
| issuer.confirmed | Count API-confirmed mints |
| issuer.unconfirmed | Flag attempts requiring reconciliation |
| issuer.failed | Count unsuccessful client calls, including missing responses |

Read productCounts() in the productAnalytics module for a copy of the current
page's totals. Divide confirmed by reviews for funnel completion and failures
by submissions for client reliability. Report no rate for a zero denominator.
These are attempts, not unique patients. A failed call can still reach the ledger.

Retention ends when the page context is discarded. No browser storage,
transport, timestamps, user identifiers or free-form properties are used.
The counter accepts exactly one allowlisted name. Tests cover rejected tokens,
wallets and vaccine details. Low counts can still disclose activity on a shared
device. Keep totals local. Any new field, export or persistent retention requires
privacy-owner review of purpose, access, redaction and deletion under #187 and
#216. No external collection is approved here.
