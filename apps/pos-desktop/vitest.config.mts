import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/pos-desktop',
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    name: 'pos-desktop',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['{src,counter}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../coverage/apps/pos-desktop',
      provider: 'v8' as const,
    },
  },
}));
