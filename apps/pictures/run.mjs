// cargo, with everything it downloads and builds kept inside the repository's folder (git-ignored), not in a person's home.
//   node apps/pictures/run.mjs build | test
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const target = path.join(root, 'tmp/pictures/target');
const what = process.argv[2];
if (what !== 'build' && what !== 'test') throw new Error('build or test');
const r = spawnSync('cargo', [what, '--release', '--locked', '--manifest-path', path.join(root, 'apps/pictures/Cargo.toml')], {
  stdio: 'inherit',
  env: { ...process.env, CARGO_HOME: path.join(root, 'tmp/pictures/cargo'), CARGO_TARGET_DIR: target },
});
if (r.error) console.error(`cargo could not be started (${r.error.message}). Rust is needed: https://rustup.rs`);
if (r.status === 0 && what === 'build') {
  mkdirSync(path.join(root, 'dist/apps/pictures'), { recursive: true });
  copyFileSync(path.join(target, 'release/pictures'), path.join(root, 'dist/apps/pictures/pictures'));
}
process.exit(r.status ?? 1);
