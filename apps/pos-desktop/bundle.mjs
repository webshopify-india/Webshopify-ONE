// The window's other side: main process and preload, each one file, beside the window Angular built. Nothing of node_modules is needed at run time.
import { build } from 'esbuild';
await build({
  entryPoints: ['apps/pos-desktop/electron/main.ts', 'apps/pos-desktop/electron/preload.ts'],
  outdir: 'dist/apps/pos-desktop/electron',
  outExtension: { '.js': '.cjs' },
  bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], tsconfig: 'tsconfig.base.json', sourcemap: true, logLevel: 'warning',
});
