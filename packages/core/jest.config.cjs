// Tests read local dates (a note's day, a deadline), so the zone is fixed rather than the machine's: west of UTC, where a late-evening UTC timestamp is still the day before.
// Set here, in the process that starts the workers, because a test's own `process.env.TZ` write does not reach the real environment.
process.env.TZ = 'America/Sao_Paulo';

module.exports = {
  preset: 'ts-jest',
  // At most 3 workers, each restarted past 1 GB, so a full run stays within a few GB of RAM.
  maxWorkers: 3,
  workerIdleMemoryLimit: '1GB',
  testEnvironment: 'node',
  // Agents read this output: print failures and totals only, and hide console output.
  reporters: [['summary', { summaryThreshold: 0 }]],
  silent: true,
  // DOM tests opt into jsdom per file; they still resolve packages such as yaml to their Node (CommonJS) builds.
  testEnvironmentOptions: { customExportConditions: ['node', 'node-addons'] },
  // TypeScript 7 ships only the native compiler, without the JS API ts-jest
  // needs, so tests compile with the aliased TypeScript 6 package instead
  // (same arrangement as packages/vscode; see the root .pnpmfile.cjs).
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { compiler: 'typescript-js', tsconfig: '<rootDir>/tsconfig.test.json' }],
  },
  roots: ['<rootDir>/__tests__', '<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    // Tests run against source, not the built package.
    '^@labshelf/core$': '<rootDir>/src/index.ts',
    // pdfjs-dist uses import.meta.url (ESM-only) and cannot be loaded in Jest CJS mode.
    'pdfjs-dist/legacy/build/pdf\\.worker\\.mjs': '<rootDir>/__mocks__/pdfjs-worker-legacy.js',
    'pdfjs-dist/legacy/build/pdf\\.mjs': '<rootDir>/__mocks__/pdfjs-dist-legacy.js',
    // Remap .js extensions in relative imports so ts-jest resolves the .ts files.
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  setupFilesAfterEnv: ['<rootDir>/__tests__/setup.ts'],
  testTimeout: 60000,
};
