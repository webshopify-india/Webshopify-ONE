#!/usr/bin/env node
/**
 * Draw the picture shown when a link to one.webshopify.in is shared (WhatsApp,
 * messages, social sites): 1200 x 630, one per language, in the entry site's look.
 * The words come from the entry dictionary, so the picture cannot say something
 * the page does not.
 *
 *   node scripts/design/share-image.mjs
 *
 * Writes apps/admin-web/public/brand/share-en.png and share-ta.png. Run it again
 * when the heading of the introduction changes.
 */
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = path.join(root, 'apps/admin-web/public/brand');
// Fonts are placed inside the page itself: a page made from a string may not read files.
const font = (file) => `data:font/woff2;base64,${readFileSync(path.join(root, 'node_modules', file)).toString('base64')}`;
const symbol = `data:image/png;base64,${readFileSync(path.join(out, 'webshopify-symbol.png')).toString('base64')}`;

// The dictionary is TypeScript; the few strings needed are read from its text.
const dictionary = readFileSync(path.join(root, 'libs/shared/i18n/src/lib/entry.dictionary.ts'), 'utf8');
const block = (lang) => dictionary.slice(dictionary.indexOf(`  ${lang}: {`), lang === 'ta' ? dictionary.indexOf('  en: {') : undefined);
const text = (lang, key) => {
  const match = new RegExp(`'${key.replace(/\./g, '\\.')}':\\s*(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)")`).exec(block(lang));
  if (!match) throw new Error(`${key} not found for ${lang}`);
  return (match[1] ?? match[2]).replace(/\\(['"])/g, '$1');
};
const escape = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const page = (lang) => {
  const title = text(lang, 'entry.hero.title');
  const accent = text(lang, 'entry.hero.accent');
  const at = title.lastIndexOf(accent);
  const heading = at < 0 ? escape(title) : `${escape(title.slice(0, at))}<span>${escape(accent)}</span>${escape(title.slice(at + accent.length))}`;
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>
    @font-face { font-family: Barlow; font-weight: 500; src: url(${font('@fontsource/barlow/files/barlow-latin-500-normal.woff2')}); }
    @font-face { font-family: Barlow; font-weight: 600; src: url(${font('@fontsource/barlow/files/barlow-latin-600-normal.woff2')}); }
    @font-face { font-family: Barlow; font-weight: 700; src: url(${font('@fontsource/barlow/files/barlow-latin-700-normal.woff2')}); }
    @font-face { font-family: 'Noto Sans Tamil'; font-weight: 100 900; src: url(${font('@fontsource-variable/noto-sans-tamil/files/noto-sans-tamil-tamil-wght-normal.woff2')}); }
    * { box-sizing: border-box; margin: 0; }
    body { width: 1200px; height: 630px; padding: 64px 72px; display: flex; flex-direction: column; justify-content: space-between; color: #f5f7fa;
      font-family: Barlow, 'Noto Sans Tamil', sans-serif;
      background: radial-gradient(900px 520px at 82% -10%, rgba(148,114,255,.22), transparent 60%), radial-gradient(700px 480px at 0% 110%, rgba(100,245,209,.16), transparent 60%), #05070d; }
    .grid { position: absolute; inset: 0; background-image: linear-gradient(rgba(255,255,255,.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.04) 1px, transparent 1px); background-size: 72px 72px;
      -webkit-mask-image: radial-gradient(ellipse 70% 70% at 70% 40%, #000 20%, transparent 75%); }
    header, main, footer { position: relative; }
    header { display: flex; align-items: center; gap: 18px; }
    header img { height: 52px; }
    header strong { display: block; font-size: 30px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
    header small { display: block; margin-top: 4px; font-size: 17px; color: #a0a8b8; }
    h1 { max-width: 980px; font-size: ${lang === 'ta' ? 54 : 74}px; line-height: ${lang === 'ta' ? 1.38 : 1.05}; font-weight: 700; letter-spacing: ${lang === 'ta' ? 0 : '-0.03em'}; }
    h1 span { background: linear-gradient(100deg, #f5f7fa 5%, #bff8e9 45%, #b9a5ff 95%); -webkit-background-clip: text; color: transparent; padding-block: .1em; }
    footer { display: flex; justify-content: space-between; align-items: center; font-size: 22px; color: #a0a8b8; }
    footer b { padding: 10px 22px; border-radius: 999px; background: #64f5d1; color: #04130f; font-weight: 600; font-size: 22px; }
  </style></head><body><div class="grid"></div>
    <header><img src="${symbol}" alt=""><div><strong>Webshopify One</strong><small>${escape(text(lang, 'entry.nav.by'))}</small></div></header>
    <main><h1>${heading}</h1></main>
    <footer><span>one.webshopify.in</span><b>${escape(text(lang, 'entry.nav.start'))}</b></footer>
  </body></html>`;
};

const browser = await chromium.launch();
try {
  for (const lang of ['en', 'ta']) {
    const context = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    const tab = await context.newPage();
    await tab.setContent(page(lang), { waitUntil: 'load' });
    await tab.evaluate(() => document.fonts.ready);
    const file = path.join(out, `share-${lang}.png`);
    await tab.screenshot({ path: file });
    await context.close();
    console.log(path.relative(root, file));
  }
} finally {
  await browser.close();
}
