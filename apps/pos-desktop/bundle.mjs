// What runs beside the window Angular built: Electron's two files and the counter's program for Tauri, each one file.
// Nothing of node_modules is needed at run time.
import { build } from 'esbuild';
import { cp, readFile, writeFile } from 'node:fs/promises';

const out = 'dist/apps/pos-desktop';
const common = { bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outExtension: { '.js': '.cjs' }, tsconfig: 'tsconfig.base.json', sourcemap: true, logLevel: 'warning' };
await build({ ...common, entryPoints: ['apps/pos-desktop/electron/main.ts', 'apps/pos-desktop/electron/preload.ts'], outdir: `${out}/electron`, target: 'node24' });
await build({ ...common, entryPoints: ['apps/pos-desktop/counter/helper.ts'], outdir: `${out}/tauri`, target: 'node22' });

// The same window for Tauri, but for the name of the nonce: Tauri writes its own into this word.
await cp(`${out}/window`, `${out}/window-tauri`, { recursive: true });
const page = `${out}/window-tauri/index.html`;
await writeFile(page, (await readFile(page, 'utf8')).replaceAll('WSO_CSP_NONCE_PLACEHOLDER', '__TAURI_STYLE_NONCE__'));
