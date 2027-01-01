#!/usr/bin/env node
/**
 * Known advisories against the Rust packages of apps/pictures and apps/engine (SB-43): asks osv.dev, which carries RustSec's list, for each
 * package and version of Cargo.lock. Any advisory fails, unless it is named below with its reason.
 */
import { readFileSync } from 'node:fs';

const ACCEPTED = {};
const crates = ['pictures', 'engine'].flatMap((app) =>
  [...readFileSync(new URL(`../../apps/${app}/Cargo.lock`, import.meta.url), 'utf8').matchAll(/\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"\nsource = /g)].map(([, name, version]) => ({ name, version })),
);
if (crates.length < 10) throw new Error(`only ${crates.length} packages read`);
const res = await fetch('https://api.osv.dev/v1/querybatch', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ queries: crates.map(({ name, version }) => ({ version, package: { name, ecosystem: 'crates.io' } })) }),
  signal: AbortSignal.timeout(30_000),
});
if (!res.ok) throw new Error(`osv.dev answered ${res.status}`);
const { results } = await res.json();
if (results?.length !== crates.length) throw new Error('osv.dev did not answer for every package');
const found = results.flatMap((r, i) => (r.vulns ?? []).map((v) => ({ id: v.id, of: `${crates[i].name} ${crates[i].version}` }))).filter((v) => !(v.id in ACCEPTED));
for (const v of found) console.log(`FAIL  ${v.id} in ${v.of}: https://osv.dev/vulnerability/${v.id}`);
console.log(`${crates.length} packages asked for, ${found.length} advisories`);
process.exit(found.length ? 1 : 0);
