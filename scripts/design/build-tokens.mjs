#!/usr/bin/env node
/**
 * Compile the design system's tokens.json (Docs/Design/design-system/project)
 * into CSS custom properties and type-style classes for the applications:
 *   libs/shared/ui/src/styles/tokens.css   (generated, committed)
 *
 * Usage: node scripts/design/build-tokens.mjs
 * The design system artifact remains the source of truth; run this after
 * mirroring a new tokens.json into the repository.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(here, '../../Docs/Design/design-system/project/tokens.json');
const target = path.resolve(here, '../../libs/shared/ui/src/styles/tokens.css');

const tokens = JSON.parse(readFileSync(source, 'utf8'));
const themes = tokens.color.themes.map((t) => t.id);
const [primary, ...others] = themes;

const alias = (value) => {
  const m = /^\{([A-Za-z0-9_.-]+)\}$/.exec(value);
  return m ? `var(--${m[1]})` : value;
};
const valueFor = (token, theme) =>
  typeof token.value === 'string' ? token.value : (token.value[theme] ?? token.value[primary]);

const lines = [];
lines.push(`/* Generated from Docs/Design/design-system/project/tokens.json by scripts/design/build-tokens.mjs. Do not edit. */`);
lines.push(`/* ${tokens.name} design tokens, version ${tokens.version}. Themes: ${themes.join(', ')}. */`);
lines.push('');

// Colours and shadows per theme
const themed = [...tokens.color.tokens.map((t) => ['color', t]), ...((tokens.shadow?.tokens ?? []).map((t) => ['shadow', t]))];
lines.push(`:root, [data-theme="${primary}"] {`);
for (const [, t] of themed) lines.push(`  --${t.name}: ${alias(valueFor(t, primary))};`);
lines.push('}');
for (const theme of others) {
  lines.push(`[data-theme="${theme}"] {`);
  for (const [, t] of themed) lines.push(`  --${t.name}: ${alias(valueFor(t, theme))};`);
  lines.push('}');
}
lines.push('');

// Theme-independent families: spacing, radius, size and any other list family
lines.push(':root {');
for (const [family, def] of Object.entries(tokens)) {
  if (['name', 'version', 'color', 'type', 'shadow'].includes(family)) continue;
  for (const t of def.tokens ?? []) lines.push(`  --${t.name}: ${t.value};`);
}
for (const [key, stack] of Object.entries(tokens.type.families)) lines.push(`  --font-${key}: ${stack};`);
lines.push('}');
lines.push('');

// Type styles as classes
for (const group of tokens.type.groups) {
  lines.push(`/* ${group.name} */`);
  for (const s of group.styles) {
    const family = s.family ?? group.family;
    const parts = [`font-family: var(--font-${family})`, `font-size: ${s.fontSize}`, `line-height: ${s.lineHeight}`, `font-weight: ${s.fontWeight}`];
    if (s.letterSpacing) parts.push(`letter-spacing: ${s.letterSpacing}`);
    lines.push(`.${s.name} { ${parts.join('; ')}; }`);
  }
  lines.push('');
}

mkdirSync(path.dirname(target), { recursive: true });
writeFileSync(target, lines.join('\n'));
console.log(`wrote ${path.relative(process.cwd(), target)} (${tokens.color.tokens.length} colours, ${themes.length} themes, ${tokens.type.groups.reduce((n, g) => n + g.styles.length, 0)} type styles)`);
