// cargo, with everything it downloads and builds kept inside the repository's folder (git-ignored), not in a person's home.
//   node scripts/rust/cargo.mjs <engine | pictures> <build | test>
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [name, what] = process.argv.slice(2);
if (!['engine', 'pictures'].includes(name) || !['build', 'test'].includes(what)) throw new Error('engine or pictures, then build or test');
const target = path.join(root, 'tmp/rust', name);
// Gives way to everything else on a shared machine, and takes two processors at most; in CI the machine is its own.
const gentle = process.env.CI ? ['cargo'] : ['nice', '-n', '15', 'cargo'];
const r = spawnSync(gentle[0], [...gentle.slice(1), what, ...(process.env.CI ? [] : ['--jobs', '2']), '--release', '--locked', '--manifest-path', path.join(root, 'apps', name, 'Cargo.toml')], {
  stdio: 'inherit',
  env: { ...process.env, CARGO_HOME: path.join(root, 'tmp/rust/cargo'), CARGO_TARGET_DIR: target },
});
if (r.error) console.error(`cargo could not be started (${r.error.message}). Rust is needed: https://rustup.rs`);
if (r.status === 0 && what === 'build') {
  mkdirSync(path.join(root, 'dist/apps', name), { recursive: true });
  copyFileSync(path.join(target, 'release', name), path.join(root, 'dist/apps', name, name));
}
process.exit(r.status ?? 1);
