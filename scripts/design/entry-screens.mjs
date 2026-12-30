#!/usr/bin/env node
/**
 * Make the pictures of the product that the entry site shows (the hero of the
 * introduction page) from the browser suite's own screenshots, so the picture
 * is always a real screen with the suite's sample data and never a drawing.
 *
 *   1. run the browser suite:  pnpm exec playwright test --config apps/admin-web-e2e/playwright.config.mts
 *   2. node scripts/design/entry-screens.mjs
 *   3. look at apps/admin-web/public/screens/ and commit the files that changed
 *
 * Run it again when the Products page changes its look.
 */
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const from = path.join(root, 'dist/.playwright/apps/admin-web-e2e/test-output');
const to = path.join(root, 'apps/admin-web/public/screens');

/** The newest file of that name anywhere under the suite's output. */
function newest(name) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === name) found.push(full);
    }
  };
  walk(from);
  return found.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

mkdirSync(to, { recursive: true });
for (const lang of ['en', 'ta']) {
  const source = newest(`entry-products-${lang}.png`);
  if (!source) {
    console.error(`entry-products-${lang}.png not found under ${path.relative(root, from)}: run the browser suite first`);
    process.exit(1);
  }
  const target = path.join(to, `products-${lang}.webp`);
  const info = await sharp(source).webp({ quality: 84, effort: 6 }).toFile(target);
  console.log(`${path.relative(root, target)}  ${info.width}x${info.height}  ${(info.size / 1024).toFixed(1)} kB`);
}
