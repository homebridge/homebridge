import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    coverage: {
      include: ['src/**'],
      // `npm run test-coverage` (which the CI runs) fails below these levels,
      // so a change that leaves a lot of new code without tests is noticed.
      // They sit a few points under what the tests reach (93% of statements
      // and lines, 88% of branches, 91% of functions): raise them as that goes up.
      thresholds: {
        statements: 90,
        branches: 85,
        functions: 88,
        lines: 90,
      },
    },
    pool: 'threads',
    testTimeout: 10000,
  },
})
