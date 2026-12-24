/**
 * Shared, deterministic Stellar response fixtures (#171).
 *
 * These fixtures replace brittle hand-built RPC mocks with objects that match
 * the response shapes produced by the supported `@stellar/stellar-sdk` version.
 * Every value here is fixed (no randomness, no timestamps) so tests remain
 * deterministic across runs.
 *
 * SDK UPGRADE PROCESS
 * -------------------
 * When bumping `@stellar/stellar-sdk` in `backend/package.json`:
 *   1. Update `SUPPORTED_SDK_VERSION` below to the newly installed version.
 *   2. Re-verify each fixture shape against the new SDK's TypeScript types
 *      (e.g. `SorobanRpc.Api.SimulateTransactionResponse`,
 *      `SorobanRpc.Api.SendTransactionResponse`,
 *      `SorobanRpc.Api.GetTransactionResponse`, `Horizon.AccountResponse`).
 *   3. Adjust any renamed/added/removed fields and update the tests that
 *      consume these fixtures.
 *   4. Run the backend test suite to confirm the fixtures still parse through
 *      the SDK's response decoders.
 *
 * The fixtures are intentionally plain objects/factories so they can be
 * serialized, cloned, or passed straight into SDK helpers without side effects.
 */

'use strict';

/**
 * Version of `@stellar/stellar-sdk` these fixtures are verified against.
 * Keep in sync with the installed dependency (see SDK UPGRADE PROCESS above).
 */
const SUPPORTED_SDK_VERSION = '12.2.0';

/** Fixed identifiers used across fixtures (no randomness). */
const FIXED = Object.freeze({
  hash: 'a'.repeat(64),
  ledger: 1234567,
  latestLedger: 1234568,
  createdAt: 1700000000,
  accountId: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  contractId: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
  sourceAccount: 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H',
  fee: '100',
  minResourceFee: '1000',
  sequence: '1',
});

/**
 * A valid base64-encoded XDR blob placeholder. The SDK only requires the
 * string to be valid base64 when decoding; tests that need real XDR should
 * build it with the SDK itself.
 */
const VALID_XDR_BASE64 = 'AAAAAgAAAABhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYQAAAAA=';

/** A deliberately invalid base64 string for malformed-response tests. */
const INVALID_XDR_BASE64 = '!!!not-valid-base64!!!';

/* -------------------------------------------------------------------------- */
/* Successful Soroban RPC responses                                           */
/* -------------------------------------------------------------------------- */

/**
 * Successful `simulateTransaction` response.
 * Shape: SorobanRpc.Api.SimulateTransactionResponse (success variant).
 */
const simulateTransactionSuccess = Object.freeze({
  id: '1',
  latestLedger: FIXED.latestLedger,
  events: [],
  minResourceFee: FIXED.minResourceFee,
  results: [
    {
      auth: [],
      xdr: VALID_XDR_BASE64,
    },
  ],
  transactionData: VALID_XDR_BASE64,
  cost: {
    cpuInsns: '1000000',
    memBytes: '1000000',
  },
  restorePreamble: undefined,
});

/**
 * Successful `sendTransaction` response.
 * Shape: SorobanRpc.Api.SendTransactionResponse.
 */
const sendTransactionSuccess = Object.freeze({
  id: '1',
  status: 'PENDING',
  hash: FIXED.hash,
  latestLedger: FIXED.latestLedger,
  latestLedgerCloseTime: FIXED.createdAt,
});

/**
 * Successful `getTransaction` response with SUCCESS status.
 * Shape: SorobanRpc.Api.GetTransactionResponse (success variant).
 */
const getTransactionSuccess = Object.freeze({
  status: 'SUCCESS',
  latestLedger: FIXED.latestLedger,
  latestLedgerCloseTime: FIXED.createdAt,
  oldestLedger: FIXED.ledger,
  oldestLedgerCloseTime: FIXED.createdAt - 100,
  ledger: FIXED.ledger,
  createdAt: FIXED.createdAt,
  applicationOrder: 1,
  feeBump: false,
  envelopeXdr: VALID_XDR_BASE64,
  resultXdr: VALID_XDR_BASE64,
  resultMetaXdr: VALID_XDR_BASE64,
  diagnosticEventsXdr: [],
  events: {
    contractEventsXdr: [],
  },
});

/* -------------------------------------------------------------------------- */
/* Missing state                                                              */
/* -------------------------------------------------------------------------- */

/**
 * `getAccount` / Horizon account lookup returning nothing (account not found).
 * Callers typically receive `null` or a 404 error; this fixture models the
 * `null` case.
 */
const missingAccount = null;

/**
 * `getContractData` / contract data lookup returning nothing.
 * Shape: SorobanRpc.Api.GetContractDataResponse (not-found variant).
 */
const missingContractData = Object.freeze({
  result: null,
  latestLedger: FIXED.latestLedger,
});

/**
 * `getTransaction` for a transaction that is not (yet) known to the network.
 * Shape: SorobanRpc.Api.GetTransactionResponse (NOT_FOUND variant).
 */
const getTransactionNotFound = Object.freeze({
  status: 'NOT_FOUND',
  latestLedger: FIXED.latestLedger,
  latestLedgerCloseTime: FIXED.createdAt,
  oldestLedger: FIXED.ledger,
  oldestLedgerCloseTime: FIXED.createdAt - 100,
});

/* -------------------------------------------------------------------------- */
/* Timeout                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Factory returning a promise that never resolves or rejects.
 * Use with fake timers / `Promise.race` to exercise timeout handling.
 *
 * @returns {Promise<never>}
 */
function neverResolvingPromise() {
  return new Promise(() => {});
}

/**
 * Error shape thrown when an RPC call exceeds its configured timeout.
 * Mirrors the error surface callers should handle.
 */
const timeoutError = Object.freeze({
  name: 'TimeoutError',
  message: 'Stellar RPC request timed out',
  code: 'ETIMEDOUT',
  timeoutMs: 30000,
});

/**
 * Factory producing a fresh Error instance for timeout scenarios.
 *
 * @returns {Error & { code: string, timeoutMs: number }}
 */
function createTimeoutError() {
  const err = new Error(timeoutError.message);
  err.name = timeoutError.name;
  err.code = timeoutError.code;
  err.timeoutMs = timeoutError.timeoutMs;
  return err;
}

/* -------------------------------------------------------------------------- */
/* Malformed responses                                                        */
/* -------------------------------------------------------------------------- */

/**
 * `simulateTransaction` response missing `resultXdr` / `results`.
 * Shape: unexpected/incomplete payload.
 */
const malformedSimulateTransaction = Object.freeze({
  id: '1',
  latestLedger: FIXED.latestLedger,
  // `results` and `transactionData` intentionally omitted.
});

/**
 * `getTransaction` response with invalid base64 in its XDR fields.
 */
const malformedGetTransaction = Object.freeze({
  status: 'SUCCESS',
  latestLedger: FIXED.latestLedger,
  latestLedgerCloseTime: FIXED.createdAt,
  oldestLedger: FIXED.ledger,
  oldestLedgerCloseTime: FIXED.createdAt - 100,
  ledger: FIXED.ledger,
  createdAt: FIXED.createdAt,
  applicationOrder: 1,
  feeBump: false,
  envelopeXdr: INVALID_XDR_BASE64,
  resultXdr: INVALID_XDR_BASE64,
  resultMetaXdr: INVALID_XDR_BASE64,
  diagnosticEventsXdr: [],
  events: {
    contractEventsXdr: [],
  },
});

/**
 * Completely unexpected response shape (e.g. an HTML error page or a
 * truncated JSON body) that does not match any SDK response type.
 */
const malformedUnexpectedShape = Object.freeze({
  unexpected: true,
  body: '<html><body>502 Bad Gateway</body></html>',
});

/* -------------------------------------------------------------------------- */
/* Transaction failure                                                        */
/* -------------------------------------------------------------------------- */

/**
 * `getTransaction` response with FAILED status, an error resultXdr, and
 * diagnostic events describing the failure.
 * Shape: SorobanRpc.Api.GetTransactionResponse (failed variant).
 */
const getTransactionFailed = Object.freeze({
  status: 'FAILED',
  latestLedger: FIXED.latestLedger,
  latestLedgerCloseTime: FIXED.createdAt,
  oldestLedger: FIXED.ledger,
  oldestLedgerCloseTime: FIXED.createdAt - 100,
  ledger: FIXED.ledger,
  createdAt: FIXED.createdAt,
  applicationOrder: 1,
  feeBump: false,
  envelopeXdr: VALID_XDR_BASE64,
  resultXdr: VALID_XDR_BASE64,
  resultMetaXdr: VALID_XDR_BASE64,
  diagnosticEventsXdr: [VALID_XDR_BASE64],
  events: {
    contractEventsXdr: [[VALID_XDR_BASE64]],
  },
});

/**
 * `sendTransaction` response reporting an immediate error.
 * Shape: SorobanRpc.Api.SendTransactionResponse (error variant).
 */
const sendTransactionError = Object.freeze({
  id: '1',
  status: 'ERROR',
  errorResultXdr: VALID_XDR_BASE64,
  latestLedger: FIXED.latestLedger,
  latestLedgerCloseTime: FIXED.createdAt,
});

/* -------------------------------------------------------------------------- */
/* Exports                                                                    */
/* -------------------------------------------------------------------------- */

module.exports = {
  SUPPORTED_SDK_VERSION,
  FIXED,
  VALID_XDR_BASE64,
  INVALID_XDR_BASE64,

  // Success
  simulateTransactionSuccess,
  sendTransactionSuccess,
  getTransactionSuccess,

  // Missing state
  missingAccount,
  missingContractData,
  getTransactionNotFound,

  // Timeout
  neverResolvingPromise,
  timeoutError,
  createTimeoutError,

  // Malformed
  malformedSimulateTransaction,
  malformedGetTransaction,
  malformedUnexpectedShape,

  // Transaction failure
  getTransactionFailed,
  sendTransactionError,
};