#!/usr/bin/env node
/**
 * Makes the Windows installer of the billing counter (ADR-030). Needs `nx build pos-desktop` before it, and runs on Windows and
 * on Linux alike, where it needs no Wine.
 *
 *   pnpm nx build pos-desktop
 *   pnpm --dir tools/counter-installer install --ignore-workspace --frozen-lockfile --ignore-scripts
 *   node tools/counter-installer/build.mjs [--version=2026.12.31] [--fast] [--voice]
 *
 * `--voice`: with the files for finding items by voice (ADR-047), from `node tools/voice/fetch.mjs`.
 *
 * The installer is written to dist/installer. Everything fetched on the way stays inside the project, under tmp/.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { contents } from './contents.mjs';

const root = path.resolve(import.meta.dirname, '../..');
process.env['ELECTRON_BUILDER_CACHE'] = path.join(root, 'tmp/electron-builder-cache');
process.env['APP_BUILDER_TMP_DIR'] = path.join(root, 'tmp/installer/work');
process.env['electron_config_cache'] = path.join(root, 'tmp/electron-cache');
// Not signed: there is no certificate yet (Technology-Stack.md, code signing). It must not go looking for one either.
process.env['CSC_IDENTITY_AUTO_DISCOVERY'] = 'false';
const require = createRequire(import.meta.url);
const { build, Platform, Arch } = require('electron-builder');

/**
 * The uninstaller is inside the installer, and electron-builder gets it out by running the installer once: on Linux through
 * Wine. It also has a reader that takes it out without running anything, for some Macs only. That way is used here everywhere,
 * so that what is tried on Windows was made exactly like what is made on Linux.
 */
const inside = path.dirname(createRequire(require.resolve('electron-builder')).resolve('app-builder-lib/package.json'));
const { UninstallerReader } = require(path.join(inside, 'out/targets/nsis/nsisUtil.js'));
const { WineVmManager } = require(path.join(inside, 'out/vm/WineVm.js'));
WineVmManager.prototype.exec = async (installer) => {
  await UninstallerReader.exec(installer, path.join(path.dirname(installer), `${path.basename(installer, 'exe')}__uninstaller.exe`));
  return '';
};

/** The day of the build, as Release-Plan.md §1 numbers packages. */
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).split('-').map(Number).join('.');
const version = process.argv.find((a) => a.startsWith('--version='))?.slice(10) ?? today;
if (!/^\d{4}\.\d{1,2}\.\d{1,2}$/.test(version)) throw new Error(`not a version: ${version}`);

const built = path.join(root, 'dist/apps/pos-desktop');
const voice = process.argv.includes('--voice') ? path.join(root, 'tmp/voice') : null;
if (voice && readdirSync(voice).sort().join() !== 'ta.tzf.gz,tinyasr.wasm,vad.onnx.gz') throw new Error('first: node tools/voice/fetch.mjs');
const out = path.join(root, 'dist/installer');
const app = path.join(root, 'tmp/installer/app');
const modules = path.join(root, 'tmp/installer/node_modules');
rmSync(path.join(root, 'tmp/installer'), { recursive: true, force: true });
rmSync(out, { recursive: true, force: true });
mkdirSync(app, { recursive: true });
mkdirSync(process.env['APP_BUILDER_TMP_DIR'], { recursive: true });

// ---- the program: two files of ours and the window, each already in one piece ----
for (const part of ['electron', 'window']) cpSync(path.join(built, part), path.join(app, part), { recursive: true, filter: (f) => !f.endsWith('.map') });
cpSync(path.join(built, '3rdpartylicenses.txt'), path.join(app, '3rdpartylicenses.txt'));
writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'webshopify-one-counter', productName: 'Webshopify One Counter', version, description: 'Webshopify One billing counter', author: 'Webshopify India', private: true, main: 'electron/main.cjs' }, null, 2));

// ---- koffi, which speaks to Windows' print queues (ADR-025): compiled code, and only that for Windows ----
const { version: koffi } = JSON.parse(readFileSync(path.join(root, 'node_modules/koffi/package.json'), 'utf8'));
cpSync(path.join(root, 'node_modules/koffi'), path.join(modules, 'koffi'), { recursive: true, dereference: true, filter: (f) => !/[\\/](doc|vendor|lib|CHANGELOG\.md|README\.md|cnoke\.cjs)$/.test(f) && !/\.(cc|hh|h|S|asm|txt\.in)$/.test(f) });
const lock = readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8');
const native = `@koromix/koffi-win32-x64@${koffi}`;
const wanted = new RegExp(`'${native}':\\s+resolution: \\{integrity: sha512-([^}]+)\\}`).exec(lock)?.[1];
if (!wanted) throw new Error(`${native} is not in the lockfile`);
const answer = await fetch(`https://registry.npmjs.org/@koromix/koffi-win32-x64/-/koffi-win32-x64-${koffi}.tgz`);
const packed = Buffer.from(await answer.arrayBuffer());
// The same bytes the lockfile names, wherever they came from.
if (createHash('sha512').update(packed).digest('base64') !== wanted) throw new Error(`${native} is not what the lockfile says`);
const nativeDir = path.join(modules, '@koromix/koffi-win32-x64');
mkdirSync(nativeDir, { recursive: true });
writeFileSync(path.join(root, 'tmp/installer/koffi.tgz'), packed);
execFileSync('tar', ['-xzf', 'koffi.tgz', '--strip-components=1', '-C', 'node_modules/@koromix/koffi-win32-x64'], { cwd: path.join(root, 'tmp/installer') });

await build({
  targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
  publish: 'never',
  projectDir: app,
  config: {
    appId: 'in.webshopify.one.counter',
    productName: 'Webshopify One Counter',
    copyright: 'Webshopify India',
    electronVersion: JSON.parse(readFileSync(path.join(root, 'node_modules/electron/package.json'), 'utf8')).version,
    directories: { output: out, buildResources: import.meta.dirname },
    asar: true,
    // `--fast`: a large file made quickly, for tests of an update.
    compression: process.argv.includes('--fast') ? 'store' : 'normal',
    npmRebuild: false,
    files: ['**/*'],
    extraResources: [{ from: modules, to: 'node_modules' }, ...(voice ? [{ from: voice, to: 'voice' }, { from: path.join(root, 'tools/voice/LICENSE-TinyASR.txt'), to: 'voice/LICENSE-TinyASR.txt' }] : [])],
    electronLanguages: ['en-GB', 'en-US', 'ta'],
    // The program is a billing counter and nothing else: not a Node one can hand a script to, and it runs only its own files.
    electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false, enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true, enableCookieEncryption: true },
    win: { icon: path.join(import.meta.dirname, 'icon.ico') },
    nsis: {
      // For the person who signed in to Windows: no administrator is needed, and the counter's secret is sealed for that person anyway.
      oneClick: true,
      perMachine: false,
      artifactName: 'Webshopify-One-Counter-${version}-test.${ext}',
      createDesktopShortcut: 'always',
      shortcutName: 'Webshopify One Counter',
      // Bills outlive the program: whoever removes it by mistake finds them again.
      deleteAppDataOnUninstall: false,
      // Never an administrator, so no helper to become one.
      packElevateHelper: false,
      // For updates by themselves, which are not built yet (AC-POS-015).
      differentialPackage: false,
    },
  },
});
// Every file with its number, so that two builds can be laid side by side: those packed into app.asar first.
const made = contents(path.join(out, 'win-unpacked'));
for (const f of contents(app).files) console.log(`packed ${f}`);
for (const f of made.files) console.log(`file ${f}`);
console.log(`contents ${made.number}`);
for (const f of readdirSync(out)) if (f.endsWith('.exe')) console.log(`${createHash('sha256').update(readFileSync(path.join(out, f))).digest('hex')}  ${f}`);
