#!/usr/bin/env node
/**
 * Check a running Webshopify One tile in a real browser, over HTTPS, under its
 * public host name, without touching Cloudflare or DNS.
 *
 * A throwaway NGINX container stands where the Cloudflare Tunnel will: it ends
 * TLS with a certificate made on the spot and forwards to the tile's gateway
 * over the tile's edge network, with the headers Cloudflare adds. Chromium is
 * told that the public host name is that container. So the browser sees
 * https://<public host>/ exactly as a visitor will, and the session cookie
 * (`__Host-`, Secure) is tested for real.
 *
 * It signs in once and creates a shop, so it refuses the production tile's settings file.
 *
 *   node scripts/deploy/browser-check.mjs --env-file infra/casaos/.env.check [--shots <folder>]
 *
 * The live site, through Cloudflare itself, is checked with --public. That mode
 * only reads: no stand-in, no sign-in, nothing written to the tile's data.
 *
 *   node scripts/deploy/browser-check.mjs --public https://one.webshopify.in [--shots <folder>]
 *
 * Every check prints PASS or FAIL; the exit code is the number of failures.
 */
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const value = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
/** The live site through Cloudflare: read-only. */
const live = value('public', null);
const envFile = path.resolve(root, value('env-file', 'infra/casaos/.env.check'));
const shots = value('shots', null) ? path.resolve(root, value('shots', null)) : null;
const settings = live
  ? {}
  : Object.fromEntries(
      readFileSync(envFile, 'utf8')
        .split('\n')
        .filter((line) => /^[A-Z_]+=/.test(line))
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    );
// Without --public this check signs in and creates a shop. Never on the production tile (ISS-040).
if (!live && (settings.WSO_APP_ID || 'webshopify-one') === 'webshopify-one') {
  console.error(`Refused: ${path.relative(root, envFile)} is the production tile, and this check would write a test person and a test shop into the live data. Use --public <address> to look at the live site without writing, or name a throwaway tile's settings file.`);
  process.exit(2);
}
const host = live ? new URL(live).hostname : settings.WSO_PUBLIC_HOST || 'one.webshopify.in';
const edge = settings.WSO_EDGE_NETWORK || 'webshopify-net';
const alias = settings.WSO_EDGE_ALIAS || 'webshopify-one-gateway';
const front = `${settings.WSO_APP_ID || 'webshopify-one'}-tls-check`;
const port = Number(value('port', 4443));
const origin = `https://${host}`;
const compose = ['compose', '--env-file', envFile, '-f', path.join(root, 'infra/casaos/docker-compose.yml')];

let failures = 0;
let passes = 0;
function check(name, ok, detail = '') {
  if (ok) passes += 1;
  else failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `\n      ${detail}` : ''}`);
}
const docker = (argv, options = {}) => execFileSync('docker', argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options });

// ---- The stand-in for Cloudflare -------------------------------------------------
// The one-day certificate and its key live in the project's own tmp folder (Git ignores it) and are removed at the end.
mkdirSync(path.join(root, 'tmp'), { recursive: true });
const work = mkdtempSync(path.join(root, 'tmp', 'tls-check-'));
if (!live) {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${host}`, '-addext', `subjectAltName=DNS:${host}`, '-keyout', path.join(work, 'key.pem'), '-out', path.join(work, 'cert.pem')], { stdio: 'ignore' });
  writeFileSync(
    path.join(work, 'front.conf'),
    `server {
    listen 443 ssl;
    server_name ${host};
    ssl_certificate /tls/cert.pem;
    ssl_certificate_key /tls/key.pem;
    location / {
      resolver 127.0.0.11 valid=5s ipv6=off;
      set $tile http://${alias}:80;
      proxy_pass $tile;
      proxy_http_version 1.1;
      proxy_set_header Host $host;
      proxy_set_header X-Forwarded-Proto https;
      # A documentation address (RFC 5737), as if the visitor came from the internet.
      proxy_set_header CF-Connecting-IP 203.0.113.7;
    }
  }
  `,
  );
  try {
    docker(['rm', '-f', front]);
  } catch {
    // not there
  }
  docker(['run', '-d', '--name', front, '--network', edge, '-p', `127.0.0.1:${port}:443`, '-v', `${work}:/tls:ro`, '-v', `${path.join(work, 'front.conf')}:/etc/nginx/conf.d/default.conf:ro`, 'nginx:1.28-alpine']);
}

/** The code a person would be given: the newest one in the API's log for that number. */
async function codeFor(phone) {
  const masked = `${phone.slice(0, 2)}xxxxxx${phone.slice(-2)}`;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const log = docker([...compose, 'logs', '--no-color', '--since', '2m', 'api']);
    const codes = [...log.matchAll(new RegExp(`One-time code for ${masked}: (\\d{6})`, 'g'))];
    if (codes.length) return codes[codes.length - 1][1];
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

let browser;
try {
  browser = await chromium.launch(live ? {} : { args: [`--host-resolver-rules=MAP ${host} 127.0.0.1:${port}`] });
  if (shots) mkdirSync(shots, { recursive: true });

  for (const lang of ['en', 'ta']) {
    // The live site must present a certificate the browser trusts; only the stand-in's is made on the spot.
    const context = await browser.newContext({ ignoreHTTPSErrors: !live, locale: `${lang}-IN`, viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const problems = [];
    const foreign = new Set();
    // A refused request is judged below by its address and status, not by the browser's one-line note about it.
    page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load resource') && problems.push(message.text().slice(0, 200)));
    page.on('response', (response) => {
      const pathname = new URL(response.url()).pathname;
      // The one refusal that is part of the design: a visitor who is not signed in asks who they are.
      const expected = response.status() === 401 && pathname === '/api/v1/auth/me';
      if (response.status() >= 400 && !expected) problems.push(`${response.status()} ${pathname}`);
    });
    page.on('pageerror', (error) => problems.push(String(error).slice(0, 200)));
    page.on('requestfailed', (request) => {
      // A request the browser itself gave up because the person moved to another page is not a failure of the site.
      if (request.failure()?.errorText === 'net::ERR_ABORTED') return;
      problems.push(`request failed: ${request.url().slice(0, 120)} ${request.failure()?.errorText ?? ''}`);
    });
    page.on('request', (request) => {
      const url = request.url();
      if (!url.startsWith(origin) && !url.startsWith('data:') && !url.startsWith('blob:')) foreign.add(new URL(url).origin);
    });
    await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`content policy blocked ${e.violatedDirective} ${e.blockedURI}`)));

    const home = lang === 'ta' ? '/ta' : '/';
    const first = await page.goto(`${origin}/`, { waitUntil: 'networkidle' });
    const hops = [];
    for (let request = first.request(); request; request = request.redirectedFrom()) hops.unshift(new URL(request.url()).pathname);
    check(`[${lang}] the root address opens in the browser's language without showing the other one first`, new URL(page.url()).pathname === home && hops.join(' > ') === (lang === 'ta' ? '/ > /ta' : '/'), `${hops.join(' > ')} ended at ${page.url()}`);
    check(`[${lang}] the page is in ${lang}`, (await page.locator('html').getAttribute('lang')) === lang);
    await page.locator('[ngh]').first().waitFor({ state: 'detached', timeout: 15000 }).catch(() => undefined);

    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/['"]/g, ''));
    });
    check(`[${lang}] the page's fonts come from this site and are loaded (${lang === 'ta' ? 'Noto Sans Tamil' : 'Barlow'})`, fonts.some((f) => f.startsWith(lang === 'ta' ? 'Noto Sans Tamil' : 'Barlow')), `loaded: ${[...new Set(fonts)].join(', ')}`);
    // The content policy (ADR-016): nothing inline runs or styles the page unless it carries this request's nonce.
    const policy = first.headers()['content-security-policy'] ?? '';
    check(`[${lang}] the page's policy allows no script or style written into a page without the request's nonce`, /script-src 'self' 'nonce-[^']{16,}'/.test(policy) && /style-src 'self' 'nonce-[^']{16,}'/.test(policy) && !/unsafe-/.test(policy), policy);
    // A policy that blocked the page's own styles would be just as wrong: look at what the browser applied.
    const styled = await page.evaluate(() => ({
      componentStyle: getComputedStyle(document.querySelector('ws-brand')).display,
      fullStylesheet: [...document.querySelectorAll('link[rel="stylesheet"]')].every((l) => l.media === '' || l.media === 'all'),
    }));
    check(`[${lang}] under that policy the page is styled: a component's own styles and the full stylesheet apply`, styled.componentStyle === 'contents' && styled.fullStylesheet, JSON.stringify(styled));
    const picture = page.locator('.shot img');
    check(`[${lang}] the picture of the product is shown`, await picture.evaluate((img) => img.complete && img.naturalWidth > 0));
    if (shots) await page.screenshot({ path: path.join(shots, `tile-home-${lang}.png`) });

    // The language control: its choice is remembered for the gateway, and wins over the browser's language.
    const other = lang === 'ta' ? 'en' : 'ta';
    await page.getByRole('banner').getByRole('link', { name: other === 'ta' ? 'தமிழ்' : 'English', exact: true }).click();
    await page.waitForURL(`${origin}${other === 'ta' ? '/ta' : '/'}`);
    const choice = (await context.cookies(origin)).find((c) => c.name === 'wso_lang');
    check(`[${lang}] choosing the other language is remembered on this device, for this host only`, choice?.value === other && choice.secure === true && choice.domain === host, JSON.stringify(choice));
    const again = await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
    check(`[${lang}] after that choice the root address opens in the chosen language`, new URL(page.url()).pathname === (other === 'ta' ? '/ta' : '/') && again.status() === 200, page.url());
    await page.getByRole('banner').getByRole('link', { name: lang === 'ta' ? 'தமிழ்' : 'English', exact: true }).click();
    await page.waitForURL(`${origin}${home}`);

    if (live) {
      // Read-only from here: the plans and the way in are shown, and nothing is entered.
      await page.getByRole('banner').getByRole('link', { name: /^(Plans|திட்டங்கள்)$/ }).click();
      await page.waitForURL(`${origin}${lang === 'ta' ? '/ta/pricing' : '/pricing'}`);
      // The note appears once the plan list has been read from the API.
      const note = await page
        .locator('.tiles__note')
        .waitFor({ timeout: 15000 })
        .then(() => true, () => false);
      check(`[${lang}] the plans page shows the demo and says paid plans are not open yet`, note && (await page.locator('.tiles .tile').count()) === 1);
      await page.goto(`${origin}/sign-in`, { waitUntil: 'networkidle' });
      check(`[${lang}] the sign-in page is shown in ${lang}`, (await page.locator('#phone').count()) === 1 && (await page.locator('html').getAttribute('lang')) === lang);
      if (shots) await page.screenshot({ path: path.join(shots, `live-sign-in-${lang}.png`) });
      check(`[${lang}] nothing was blocked, failed or reported as an error in the browser`, problems.length === 0, problems.join('\n      '));
      check(`[${lang}] no request left the site (fonts, scripts and pictures are its own)`, foreign.size === 0, [...foreign].join(', '));
      await context.close();
      continue;
    }

    // From the introduction to a working shop.
    await page.locator('.hero a[href="/start"]').click();
    await page.waitForURL(`${origin}/start`);
    await page.locator('.tile--featured button').click();
    await page.waitForURL(`${origin}/sign-in`);
    const phone = `6${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
    await page.locator('#phone').fill(phone);
    await page.locator('form button[type="submit"]').click();
    await page.locator('#code').waitFor();
    check(`[${lang}] the sign-in page says the code is passed on by a person, and shows no code`, (await page.locator('[data-testid="operator-code"]').count()) === 1 && !/\b\d{6}\b/.test(await page.locator('main').innerText()));
    if (shots) await page.screenshot({ path: path.join(shots, `tile-code-${lang}.png`) });
    const code = await codeFor(phone);
    check(`[${lang}] the operator finds the code in the API log`, Boolean(code));
    await page.locator('#code').fill(code ?? '000000');
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL(`${origin}/setup`);
    const session = (await context.cookies(origin)).find((c) => c.name === '__Host-wso_session');
    check(`[${lang}] the browser keeps the session cookie: __Host-, Secure, HttpOnly, SameSite=Lax, this host only`, Boolean(session) && session.secure && session.httpOnly && session.sameSite === 'Lax' && session.domain === host && session.path === '/', JSON.stringify({ ...session, value: '<hidden>' }));

    await page.locator('#ownerName').fill('Kavitha');
    await page.locator('#tradeName').fill(lang === 'ta' ? 'Check Stores TA' : 'Check Stores EN');
    await page.locator('#legalName').fill('Check Stores');
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL(`${origin}/app`);
    await page.locator('.shell__notice').waitFor();
    check(`[${lang}] a new shop starts as a demo with five days left`, /5/.test(await page.locator('.shell__notice').innerText()), await page.locator('.shell__notice').innerText());
    if (shots) await page.screenshot({ path: path.join(shots, `tile-dashboard-${lang}.png`) });
    await page.reload({ waitUntil: 'networkidle' });
    check(`[${lang}] the session survives a reload`, new URL(page.url()).pathname === '/app' && (await page.locator('.shell__notice').count()) === 1, page.url());

    // Every screen of the application, each loaded afresh and so under a nonce of its own.
    const screens = ['/app/branches', '/app/terminals', '/app/users', '/app/products', '/app/products/import', '/app/labels', '/app/labels/pack', '/app/stock', '/app/expiry', '/app/counts', '/app/transfers', '/app/transfers/new', '/app/purchases', '/app/purchases/new', '/app/suppliers', '/app/subscription'];
    const blank = [];
    for (const screen of screens) {
      await page.goto(`${origin}${screen}`, { waitUntil: 'networkidle' });
      const heading = await page.locator('main h1').first().innerText({ timeout: 15000 }).catch(() => '');
      if (!heading.trim() || new URL(page.url()).pathname !== screen) blank.push(screen);
    }
    check(`[${lang}] every screen of the application opens under the content policy (${screens.length} screens)`, blank.length === 0, `not shown: ${blank.join(', ')}`);
    await page.goto(`${origin}/app/products`, { waitUntil: 'networkidle' });
    await page.locator('td.empty').waitFor({ timeout: 15000 }).catch(() => undefined);
    const look = await page.evaluate(() => ({
      sharedClass: getComputedStyle(document.querySelector('.ws-row--between') ?? document.body).justifyContent,
      screenStyle: getComputedStyle(document.querySelector('td.empty') ?? document.body).textAlign,
    }));
    check(`[${lang}] the application's styles apply under the policy: a shared class and a screen's own stylesheet`, look.sharedClass === 'space-between' && look.screenStyle === 'center', JSON.stringify(look));
    if (shots) await page.screenshot({ path: path.join(shots, `tile-products-${lang}.png`) });

    check(`[${lang}] nothing was blocked, failed or reported as an error in the browser`, problems.length === 0, problems.join('\n      '));
    check(`[${lang}] no request left the site (fonts, scripts and pictures are its own)`, foreign.size === 0, [...foreign].join(', '));
    await context.close();
  }
} catch (error) {
  check('the browser check ran to its end', false, String(error?.stack ?? error).slice(0, 600));
} finally {
  await browser?.close();
  if (!live) {
    try {
      docker(['rm', '-f', front]);
    } catch {
      // already gone
    }
  }
  rmSync(work, { recursive: true, force: true });
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(Math.min(failures, 100));
