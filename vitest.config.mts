import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // resolves the `@/*` alias from tsconfig.json
    tsconfigPaths: true,
  },
  test: {
    // Route handlers run in a Node context. Component tests (none yet) should
    // opt into jsdom per-file with `// @vitest-environment jsdom`.
    environment: 'node',
    include: ['__tests__/**/*.test.{ts,tsx}'],
  },
});
