// Closed vocabulary. No payloads, timestamps, storage or network transport.
const counts = new Map([
  ['issuer.review', 0],
  ['issuer.cancel', 0],
  ['issuer.submit', 0],
  ['issuer.confirmed', 0],
  ['issuer.unconfirmed', 0],
  ['issuer.failed', 0],
]);

export function countEvent(name, ...extra) {
  if (extra.length || !counts.has(name)) return false;
  counts.set(name, counts.get(name) + 1);
  return true;
}

export function productCounts() {
  return Object.fromEntries(counts);
}
