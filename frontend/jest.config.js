export default {
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/src/setupTests.js'],
  collectCoverage: true,
  coverageReporters: ['text', 'lcov', 'json-summary'],
  collectCoverageFrom: [
    'src/components/**/*.{js,jsx}',
    'src/pages/**/*.{js,jsx}',
    'src/hooks/**/*.{js,jsx}',
    '!src/**/*.test.{js,jsx}',
    '!src/**/__tests__/**',
    '!src/setupTests.js'
  ],
  coverageThreshold: {
    global: {
      branches: 30,
      functions: 30,
      lines: 40,
      statements: 40
    },
    // Critical path: wallet hooks (e.g. useFreighter)
    './src/hooks/useFreighter.{js,jsx}': {
      branches: 70,
      functions: 80,
      lines: 80,
      statements: 80
    },
    // Critical path: issuance components/pages
    './src/components/IssuerDashboard.{js,jsx}': {
      branches: 60,
      functions: 70,
      lines: 70,
      statements: 70
    },
    './src/components/ConfirmMintDialog.{js,jsx}': {
      branches: 60,
      functions: 70,
      lines: 70,
      statements: 70
    },
    './src/pages/IssuerDashboard.{js,jsx}': {
      branches: 60,
      functions: 70,
      lines: 70,
      statements: 70
    },
    // Critical path: consent hook/component
    './src/hooks/useConsent.{js,jsx}': {
      branches: 70,
      functions: 80,
      lines: 80,
      statements: 80
    },
    './src/components/ConsentBanner.{js,jsx}': {
      branches: 60,
      functions: 70,
      lines: 70,
      statements: 70
    },
    // Critical path: verification
    './src/pages/VerifyPage.{js,jsx}': {
      branches: 60,
      functions: 70,
      lines: 70,
      statements: 70
    },
    './src/components/VerificationBadge.{js,jsx}': {
      branches: 60,
      functions: 70,
      lines: 70,
      statements: 70
    },
    // Critical path: error handling
    './src/components/ErrorBoundary.{js,jsx}': {
      branches: 60,
      functions: 70,
      lines: 70,
      statements: 70
    },
    './src/components/ChunkErrorBoundary.{js,jsx}': {
      branches: 60,
      functions: 70,
      lines: 70,
      statements: 70
    }
  }
};