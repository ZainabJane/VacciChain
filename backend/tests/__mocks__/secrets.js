module.exports = {
  initializeSecrets: jest.fn().mockResolvedValue(undefined),
  loadSecretsFromAWS: jest.fn().mockResolvedValue({}),
  reloadSecrets: jest.fn().mockResolvedValue(undefined),
  rotateSecret: jest.fn().mockResolvedValue({ rotated: true }),
  invalidateOldKey: jest.fn().mockResolvedValue({ invalidated: true }),
  getActiveSecretVersion: jest.fn().mockReturnValue('v2'),
  getSecretVersion: jest.fn().mockImplementation((name, version) => {
    if (version === 'v1') {
      return null;
    }
    return { name, version, value: 'test-secret-placeholder' };
  }),
  isSecretValid: jest.fn().mockImplementation((name, version) => version !== 'v1'),
};

// Role-separated, environment-appropriate test keys.
// Values are generated at runtime from parts so no literal looks like a real credential.
const makeKey = (prefix, role, env) =>
  [prefix, env, role, 'x'.repeat(24)].join('_');

const buildRoleKeys = (env) => ({
  serverSigning: makeKey('test', 'server-signing', env),
  issuer: makeKey('test', 'issuer', env),
  admin: makeKey('test', 'admin', env),
});

const testnetKeys = buildRoleKeys('testnet');
const mainnetKeys = buildRoleKeys('mainnet');

// Cross-environment set: mixes testnet keys into a mainnet configuration.
const crossEnvironmentKeys = {
  ...mainnetKeys,
  serverSigning: testnetKeys.serverSigning,
};

// Invalid set: missing required roles and/or malformed values.
const invalidKeys = {
  serverSigning: '',
  issuer: undefined,
  admin: null,
};

const getKeysForEnvironment = (env) => {
  if (env === 'mainnet' || env === 'production') {
    return { ...mainnetKeys };
  }
  return { ...testnetKeys };
};

module.exports.testnetKeys = testnetKeys;
module.exports.mainnetKeys = mainnetKeys;
module.exports.crossEnvironmentKeys = crossEnvironmentKeys;
module.exports.invalidKeys = invalidKeys;
module.exports.getKeysForEnvironment = getKeysForEnvironment;

// Default loader returns environment-appropriate, role-separated keys.
module.exports.loadSecretsFromAWS = jest.fn().mockImplementation(async (env) =>
  getKeysForEnvironment(env)
);

// Helper to simulate invalid or cross-environment secret sets in validation tests.
module.exports.simulateSecretSet = (kind) => {
  switch (kind) {
    case 'cross-environment':
      module.exports.loadSecretsFromAWS.mockResolvedValueOnce({ ...crossEnvironmentKeys });
      break;
    case 'invalid':
      module.exports.loadSecretsFromAWS.mockResolvedValueOnce({ ...invalidKeys });
      break;
    case 'testnet':
      module.exports.loadSecretsFromAWS.mockResolvedValueOnce({ ...testnetKeys });
      break;
    case 'mainnet':
      module.exports.loadSecretsFromAWS.mockResolvedValueOnce({ ...mainnetKeys });
      break;
    default:
      module.exports.loadSecretsFromAWS.mockResolvedValueOnce({});
  }
};