/**
 * Tests for Soroban error classes and helper function signatures
 */
const {
  SorobanError,
  SorobanTransactionError,
  SorobanSimulationError,
  SorobanRpcError,
} = require('../src/stellar/soroban');
const {
  StellarClient,
  StellarTimeoutError,
  StellarRetryExhaustedError,
} = require('../src/stellar/client');

const contractErrors = require('../src/stellar/contractErrors');
const stellarFixtures = require('./fixtures/stellarResponses');

describe('Soroban Error Classes', () => {
  describe('SorobanError', () => {
    it('is an Error subclass with proper name', () => {
      const original = new Error('original error');
      const error = new SorobanError('test message', original);
      
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('SorobanError');
      expect(error.message).toBe('test message');
      expect(error.original).toBe(original);
    });

    it('can be thrown and caught', () => {
      const error = new SorobanError('test', null);
      
      expect(() => {
        throw error;
      }).toThrow(SorobanError);
    });
  });

  describe('SorobanRpcError', () => {
    it('is subclass of SorobanError', () => {
      const error = new SorobanRpcError('RPC failed', new Error('network'));
      
      expect(error).toBeInstanceOf(SorobanError);
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('SorobanRpcError');
      expect(error.message).toBe('RPC failed');
    });
  });

  describe('SorobanTransactionError', () => {
    it('is subclass of SorobanError', () => {
      const error = new SorobanTransactionError('TX failed', new Error('gas'));
      
      expect(error).toBeInstanceOf(SorobanError);
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('SorobanTransactionError');
      expect(error.message).toBe('TX failed');
    });

    it('preserves original error', () => {
      const originalError = new Error('insufficient fee');
      const error = new SorobanTransactionError('Mint failed', originalError);
      
      expect(error.original).toBe(originalError);
      expect(error.original.message).toBe('insufficient fee');
    });
  });

  describe('SorobanSimulationError', () => {
    it('is subclass of SorobanError', () => {
      const error = new SorobanSimulationError('Simulation failed', new Error('contract'));
      
      expect(error).toBeInstanceOf(SorobanError);
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('SorobanSimulationError');
      expect(error.message).toBe('Simulation failed');
    });

    it('can be caught as SorobanError', () => {
      const error = new SorobanSimulationError('Verify failed', null);
      
      expect(() => {
        throw error;
      }).toThrow(SorobanError);
    });
  });

  describe('Error Hierarchy', () => {
    it('all custom errors inherit from Error', () => {
      const errors = [
        new SorobanError('e1', null),
        new SorobanRpcError('e2', null),
        new SorobanTransactionError('e3', null),
        new SorobanSimulationError('e4', null),
      ];

      errors.forEach((err) => {
        expect(err).toBeInstanceOf(Error);
      });
    });

    it('typed errors can be distinguished', () => {
      const rpc = new SorobanRpcError('rpc', null);
      const tx = new SorobanTransactionError('tx', null);
      const sim = new SorobanSimulationError('sim', null);

      expect(rpc.name).toBe('SorobanRpcError');
      expect(tx.name).toBe('SorobanTransactionError');
      expect(sim.name).toBe('SorobanSimulationError');
    });
  });

  describe('Typed error catching', () => {
    it('instanceof checks work for error filtering', () => {
      const errors = [
        new SorobanTransactionError('tx error', null),
        new SorobanSimulationError('sim error', null),
        new Error('generic error'),
      ];

      const txErrors = errors.filter((e) => e instanceof SorobanTransactionError);
      const simErrors = errors.filter((e) => e instanceof SorobanSimulationError);
      const sorobanErrors = errors.filter((e) => e instanceof SorobanError);

      expect(txErrors).toHaveLength(1);
      expect(simErrors).toHaveLength(1);
      expect(sorobanErrors).toHaveLength(2);
    });
  });
});

describe('StellarClient timeouts and retries', () => {
  const makeClient = (overrides = {}) =>
    new StellarClient({
      timeoutMs: 50,
      maxRetries: 2,
      retryDelayMs: 1,
      ...overrides,
    });

  // Shared fixtures (versioned with the Stellar SDK upgrade process)
  const {
    success,
    missingState,
    timeout,
    malformedResponse,
    transactionFailure,
  } = stellarFixtures;

  const hanging = () => new Promise(() => {});

  describe('shared fixture shapes', () => {
    it('exposes the supported Stellar response scenarios', () => {
      expect(success).toBeDefined();
      expect(missingState).toBeDefined();
      expect(timeout).toBeDefined();
      expect(malformedResponse).toBeDefined();
      expect(transactionFailure).toBeDefined();
    });

    it('success fixture carries a ledger response', () => {
      expect(success).toHaveProperty('ledger');
      expect(success.ledger).toHaveProperty('sequence');
    });

    it('missing state fixture represents an absent ledger', () => {
      expect(missingState).toHaveProperty('ledger');
      expect(missingState.ledger).toBeNull();
    });

    it('malformed response fixture is not a valid ledger response', () => {
      expect(malformedResponse).not.toHaveProperty('ledger.sequence');
    });

    it('transaction failure fixture carries a failed status', () => {
      expect(transactionFailure).toHaveProperty('status');
      expect(transactionFailure.status).toBe('FAILED');
    });
  });

  describe('timeout enforcement', () => {
    it('rejects with a StellarTimeoutError when a call exceeds the timeout', async () => {
      const client = makeClient();
      const call = jest.fn(hanging);

      await expect(client.read('getLedger', call)).rejects.toBeInstanceOf(
        StellarTimeoutError
      );
      expect(call).toHaveBeenCalledTimes(1);
    });

    it('classifies the timeout error and attaches a correlation id', async () => {
      const client = makeClient();
      const call = jest.fn(hanging);

      const error = await client.read('getLedger', call).catch((e) => e);

      expect(error).toBeInstanceOf(SorobanError);
      expect(error.code).toBe('STELLAR_TIMEOUT');
      expect(typeof error.correlationId).toBe('string');
      expect(error.correlationId.length).toBeGreaterThan(0);
    });

    it('classifies the shared timeout fixture as a StellarTimeoutError', async () => {
      const client = makeClient({ timeoutMs: timeout.timeoutMs });
      const call = jest.fn(() => hanging());

      const error = await client.read('getLedger', call).catch((e) => e);

      expect(error).toBeInstanceOf(StellarTimeoutError);
      expect(error.code).toBe('STELLAR_TIMEOUT');
      expect(call).toHaveBeenCalledTimes(1);
    });

    it('resolves normally when the call completes within the timeout', async () => {
      const client = makeClient();

      await expect(
        client.read('getLedger', async () => success.ledger)
      ).resolves.toEqual(success.ledger);
    });
  });

  describe('retry policy for idempotent reads', () => {
    it('retries transient failures on reads and eventually succeeds', async () => {
      const client = makeClient();
      const call = jest
        .fn()
        .mockRejectedValueOnce(new Error('ECONNRESET'))
        .mockResolvedValueOnce(success.ledger);

      await expect(client.read('getLedger', call)).resolves.toEqual(
        success.ledger
      );
      expect(call).toHaveBeenCalledTimes(2);
    });

    it('retries timeouts on reads', async () => {
      const client = makeClient({ timeoutMs: timeout.timeoutMs });
      const call = jest
        .fn()
        .mockImplementationOnce(hanging)
        .mockResolvedValueOnce(success.ledger);

      await expect(client.read('getLedger', call)).resolves.toEqual(
        success.ledger
      );
      expect(call).toHaveBeenCalledTimes(2);
    });

    it('does not retry non-retryable errors on reads', async () => {
      const client = makeClient();
      const call = jest.fn().mockRejectedValue(new Error('invalid argument'));

      await expect(client.read('getLedger', call)).rejects.toBeInstanceOf(
        SorobanError
      );
      expect(call).toHaveBeenCalledTimes(1);
    });

    it('throws a classified StellarRetryExhaustedError with correlation id when retries run out', async () => {
      const client = makeClient({ maxRetries: 2 });
      const call = jest.fn().mockRejectedValue(new Error('ECONNRESET'));

      const error = await client.read('getLedger', call).catch((e) => e);

      expect(error).toBeInstanceOf(StellarRetryExhaustedError);
      expect(error).toBeInstanceOf(SorobanError);
      expect(error.code).toBe('STELLAR_RETRY_EXHAUSTED');
      expect(typeof error.correlationId).toBe('string');
      expect(error.correlationId.length).toBeGreaterThan(0);
      expect(call).toHaveBeenCalledTimes(3);
    });
  });

  describe('shared fixture classification', () => {
    it('classifies the malformed response fixture as a SorobanError', async () => {
      const client = makeClient();
      const call = jest.fn().mockResolvedValue(malformedResponse);

      const error = await client.read('getLedger', call).catch((e) => e);

      expect(error).toBeInstanceOf(SorobanError);
      expect(error.code).toBe('STELLAR_MALFORMED_RESPONSE');
      expect(call).toHaveBeenCalledTimes(1);
    });

    it('classifies the missing state fixture as a SorobanError', async () => {
      const client = makeClient();
      const call = jest.fn().mockResolvedValue(missingState);

      const error = await client.read('getLedger', call).catch((e) => e);

      expect(error).toBeInstanceOf(SorobanError);
      expect(error.code).toBe('STELLAR_MISSING_STATE');
      expect(call).toHaveBeenCalledTimes(1);
    });

    it('classifies the transaction failure fixture as a SorobanTransactionError', async () => {
      const client = makeClient();
      const call = jest.fn().mockResolvedValue(transactionFailure);

      const error = await client
        .submit('sendTransaction', call)
        .catch((e) => e);

      expect(error).toBeInstanceOf(SorobanTransactionError);
      expect(error.code).toBe('STELLAR_TRANSACTION_FAILED');
      expect(call).toHaveBeenCalledTimes(1);
    });
  });

  describe('transaction submissions', () => {
    it('does not retry transaction submissions', async () => {
      const client = makeClient({ maxRetries: 3 });
      const call = jest.fn().mockRejectedValue(new Error('ECONNRESET'));

      await expect(
        client.submit('sendTransaction', call)
      ).rejects.toBeInstanceOf(SorobanError);
      expect(call).toHaveBeenCalledTimes(1);
    });

    it('does not retry submissions on timeout', async () => {
      const client = makeClient({
        timeoutMs: timeout.timeoutMs,
        maxRetries: 3,
      });
      const call = jest.fn(hanging);

      await expect(
        client.submit('sendTransaction', call)
      ).rejects.toBeInstanceOf(StellarTimeoutError);
      expect(call).toHaveBeenCalledTimes(1);
    });

    it('attaches a correlation id to submission errors', async () => {
      const client = makeClient();
      const call = jest.fn().mockResolvedValue(transactionFailure);

      const error = await client
        .submit('sendTransaction', call)
        .catch((e) => e);

      expect(typeof error.correlationId).toBe('string');
      expect(error.correlationId.length).toBeGreaterThan(0);
    });
  });
});
