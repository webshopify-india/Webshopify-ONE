#!/usr/bin/env node
/**
 * Check a running Webshopify One tile through its gateway, the way a visitor reaches it.
 * Every check prints PASS or FAIL; the exit code is the number of failures.
 *
 * Usage:
 *   node scripts/deploy/smoke.mjs                              production tile on 127.0.0.1:4090
 *   node scripts/deploy/smoke.mjs --base http://127.0.0.1:4091 another tile
 *   node scripts/deploy/smoke.mjs --env-file <f>               the tile of that settings file, on its own port
 *   node scripts/deploy/smoke.mjs --base https://one.webshopify.in the same checks from the internet, through Cloudflare
 *   --robots noindex|index      what search engines must be told (default noindex: staging and before launch)
 *   --version <v>               the version the API must report
 *   --sign-in --env-file <f>    also sign in once with a code read from the API's log. This creates a
 *                               person in the tile's database, so it is refused for the production tile
 *                               and for any address that is not that settings file's own tile.
 *
 * Read-only unless --sign-in is given.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const envFile = value('env-file', 'infra/casaos/.env');
/** The settings of the tile named by --env-file (its id and port); empty when the file is not on this machine. */
const tile = existsSync(path.resolve(root, envFile))
  ? Object.fromEntries(
      readFileSync(path.resolve(root, envFile), 'utf8')
        .split('\n')
        .filter((line) => /^WSO_(APP_ID|GATEWAY_PORT|SITES_ZONE)=/.test(line))
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]),
    )
  : {};
// A settings file names its own tile: without --base, that tile is the one checked.
const base = new URL(value('base', `http://127.0.0.1:${args.includes('--env-file') && tile.WSO_GATEWAY_PORT ? tile.WSO_GATEWAY_PORT : 4090}`));
const robots = value('robots', 'noindex');
const expectedVersion = value('version', null);
const secure = base.protocol === 'https:';
/** On the server itself the gateway is asked directly; from the internet Cloudflare stands in between. */
const direct = ['127.0.0.1', 'localhost'].includes(base.hostname);

/** One request, no redirects followed, any header allowed (Host included). */
function request(pathname, { method = 'GET', headers = {}, body, form } = {}) {
  return new Promise((resolve) => {
    const payload = form ?? (body === undefined ? undefined : JSON.stringify(body));
    const req = (secure ? https : http).request(
      {
        host: base.hostname,
        port: base.port || (secure ? 443 : 80),
        path: pathname,
        method,
        headers: { ...(payload ? { 'content-type': form === undefined ? 'application/json' : 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(payload) } : {}), ...headers },
        timeout: 15000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (error) => resolve({ status: 0, headers: {}, text: '', error: error.message }));
    if (payload) req.write(payload);
    req.end();
  });
}

// Signing in writes a person into the tile's data. Refused before any request is made unless the
// address is the very tile whose log will be read, and that tile is not production (ISS-040).
if (flag('sign-in')) {
  const why = !args.includes('--env-file')
    ? '--sign-in needs --env-file <the settings file of a throwaway tile>'
    : !tile.WSO_APP_ID
      ? `${envFile} was not found or names no tile`
      : tile.WSO_APP_ID === 'webshopify-one'
        ? 'this is the production tile: a sign-in would write a test person into the live data'
        : !['127.0.0.1', 'localhost'].includes(base.hostname) || String(base.port || 80) !== String(tile.WSO_GATEWAY_PORT || 4090)
          ? `${base.origin} is not the tile of ${envFile} (port ${tile.WSO_GATEWAY_PORT || 4090}): the code would be asked of one tile and looked for in another`
          : null;
  if (why) {
    console.error(`Refused: ${why}.`);
    process.exit(2);
  }
}

let failures = 0;
let passes = 0;
function check(name, ok, detail = '') {
  if (ok) passes += 1;
  else failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `\n      ${detail}` : ''}`);
}
const json = (res) => {
  try {
    return JSON.parse(res.text);
  } catch {
    return null;
  }
};
const header = (res, name) => String(res.headers[name] ?? '');

console.log(`Webshopify One tile at ${base.origin}\n`);

// ---- The gateway and the two servers behind it ---------------------------------
{
  const res = await request('/healthz');
  check('gateway answers its own health check', res.status === 200 && res.text === 'ok', `${res.status} ${res.error ?? res.text.slice(0, 80)}`);
}
{
  const res = await request('/api/v1/health');
  const body = json(res);
  check('API is alive behind /api', res.status === 200 && body?.status === 'ok' && body?.service === 'api', `${res.status} ${res.text.slice(0, 120)}`);
  if (expectedVersion) check(`API reports version ${expectedVersion}`, body?.version === expectedVersion, `reported ${body?.version}`);
  check('API answers are never stored', header(res, 'cache-control') === 'no-store', `cache-control: ${header(res, 'cache-control')}`);
  check('every API answer carries a request id', /^[A-Za-z0-9._:-]{8,128}$/.test(header(res, 'x-request-id')), `x-request-id: ${header(res, 'x-request-id')}`);
}
{
  const res = await request('/api/v1/health/ready');
  check('API reaches its database', res.status === 200 && json(res)?.status === 'ready', `${res.status} ${res.text.slice(0, 160)}`);
}
{
  const res = await request('/api/v1/plans');
  const body = json(res);
  check('plan list is public and carries the demo', res.status === 200 && body?.demo?.code === 'DEMO', `${res.status} ${res.text.slice(0, 160)}`);
  check('the demo lasts five days', body?.demo?.days === 5, `days: ${body?.demo?.days}`);
  check('no plan can be bought yet (no payment partner)', body?.paymentsAvailable === false && (body?.plans ?? []).every((p) => p.purchasable === false), res.text.slice(0, 200));
}
{
  const res = await request('/api/v1/auth/me');
  check('the application refuses a visitor who is not signed in', res.status === 401, `${res.status}`);
}
{
  const res = await request('/api/v1/auth/otp/request', { method: 'POST', body: { phone: '12345' } });
  check('a wrong mobile number is refused before any code exists', res.status === 400, `${res.status} ${res.text.slice(0, 120)}`);
}

// ---- Public pages -------------------------------------------------------------
const english = { 'accept-language': 'en-IN,en;q=0.9' };
const tamil = { 'accept-language': 'ta-IN,ta;q=0.9,en;q=0.8' };
let home;
{
  home = await request('/', { headers: english });
  check('introduction in English at /', home.status === 200 && /<html[^>]*lang="en"/.test(home.text) && /<h1[\s>]/.test(home.text), `${home.status}`);
  check('the root address says its answer depends on the language', /accept-language/i.test(header(home, 'vary')) && /cookie/i.test(header(home, 'vary')), `vary: ${header(home, 'vary')}`);
  check('pages are checked with the server on every visit', header(home, 'cache-control') === 'no-cache', `cache-control: ${header(home, 'cache-control')}`);
  const csp = header(home, 'content-security-policy');
  check("content policy: this origin only, no framing", csp.includes("default-src 'self'") && csp.includes("frame-ancestors 'none'") && csp.includes("object-src 'none'"), csp);
  check(
    'security headers on pages: HTTPS only, no content-type guessing, no framing, a referrer policy, a permissions policy, an opener policy',
    header(home, 'x-content-type-options') === 'nosniff' &&
      header(home, 'x-frame-options') === 'DENY' &&
      header(home, 'strict-transport-security').startsWith('max-age=') &&
      header(home, 'referrer-policy') === 'strict-origin-when-cross-origin' &&
      /camera=\(\)/.test(header(home, 'permissions-policy')) &&
      /geolocation=\(\)/.test(header(home, 'permissions-policy')) &&
      header(home, 'cross-origin-opener-policy') === 'same-origin',
    JSON.stringify(Object.fromEntries(['x-content-type-options', 'x-frame-options', 'strict-transport-security', 'referrer-policy', 'permissions-policy', 'cross-origin-opener-policy'].map((name) => [name, header(home, name)]))),
  );
  check('the server software is not named', !/nginx\/|express/i.test(`${header(home, 'server')} ${header(home, 'x-powered-by')}`), `server: ${header(home, 'server')} x-powered-by: ${header(home, 'x-powered-by')}`);
  const told = header(home, 'x-robots-tag');
  if (robots === 'index') check('search engines may list the public pages', !/noindex/i.test(told), `x-robots-tag: ${told}`);
  else check('search engines are told not to list the site', /noindex/i.test(told), `x-robots-tag: ${told}`);
}
{
  const res = await request('/', { headers: tamil });
  check('a Tamil browser is sent from / to /ta before any page loads', res.status === 302 && header(res, 'location') === '/ta', `${res.status} location: ${header(res, 'location')}`);
}
{
  const res = await request('/', { headers: { ...tamil, cookie: 'wso_lang=en' } });
  check('a device that chose English stays on / even in a Tamil browser', res.status === 200 && /<html[^>]*lang="en"/.test(res.text), `${res.status}`);
}
{
  const res = await request('/', { headers: { ...english, cookie: 'wso_lang=ta' } });
  check('a device that chose Tamil goes to /ta even in an English browser', res.status === 302 && header(res, 'location') === '/ta', `${res.status} location: ${header(res, 'location')}`);
}
{
  const res = await request('/ta', { headers: english });
  check('introduction in Tamil at /ta, whatever the browser asks for', res.status === 200 && /<html[^>]*lang="ta"/.test(res.text), `${res.status}`);
}
for (const [page, lang] of [
  ['/pricing', 'en'],
  ['/ta/pricing', 'ta'],
]) {
  const res = await request(page);
  check(`plans page at ${page}`, res.status === 200 && new RegExp(`<html[^>]*lang="${lang}"`).test(res.text), `${res.status}`);
}
{
  const res = await request('/ta/');
  check('an address with a trailing slash goes to the one without', res.status === 301 && header(res, 'location') === '/ta', `${res.status} location: ${header(res, 'location')}`);
}
for (const page of ['/start', '/sign-in', '/setup', '/app', '/app/products']) {
  const res = await request(page);
  check(`${page} is served and kept out of search engines`, res.status === 200 && /noindex/i.test(header(res, 'x-robots-tag')), `${res.status} x-robots-tag: ${header(res, 'x-robots-tag')}`);
}
{
  const res = await request('/no-such-page');
  check('an address that does not exist answers 404', res.status === 404, `${res.status}`);
}

// ---- The content policy (ADR-016) -----------------------------------------------
/**
 * What the policy asks of a page: scripts and styles from this site's own files, or written
 * into the page with this request's nonce, and nothing inline besides. Returns what is wrong.
 */
function policyFaults(res) {
  const faults = [];
  const csp = header(res, 'content-security-policy');
  const nonce = /script-src 'self' 'nonce-([A-Za-z0-9+/_=-]{16,})'/.exec(csp)?.[1];
  if (!nonce) faults.push(`script-src names no nonce: ${csp || 'no policy at all'}`);
  if (/unsafe-(inline|eval|hashes)/.test(csp)) faults.push('the policy allows an unsafe source');
  if (nonce && !csp.includes(`style-src 'self' 'nonce-${nonce}'`)) faults.push('style-src does not name the same nonce');
  if (res.text.includes('WSO_CSP_NONCE_PLACEHOLDER')) faults.push('the placeholder reached the visitor');
  // Every script that would run (not data such as JSON) and every style block.
  const inline = [...res.text.matchAll(/<(script|style)\b([^>]*)>/g)].filter(([, tag, attrs]) => tag === 'style' || (!/\bsrc=/.test(attrs) && !/type="application\/(ld\+)?json"/.test(attrs)));
  if (inline.length === 0) faults.push('no inline script or style in the page: this check looked at nothing');
  for (const [, tag, attrs] of inline) if (nonce && !attrs.includes(`nonce="${nonce}"`)) faults.push(`a <${tag}> without this request's nonce`);
  if (/<[a-z][^>]*\sstyle="/i.test(res.text)) faults.push('a style attribute in the markup');
  if (/<[a-z][^>]*\son[a-z]+="/i.test(res.text)) faults.push('an event handler in the markup');
  return { nonce, faults };
}
{
  // Pages built ahead, the application's shell, and the page for an address that does not exist.
  const pages = ['/', '/ta', '/pricing', '/sign-in', '/app', '/app/purchases', '/no-such-page'];
  const nonces = new Set();
  for (const page of pages) {
    const res = await request(page, { headers: english });
    const { nonce, faults } = policyFaults(res);
    check(`${page}: scripts and styles run only from this site's files or with this request's nonce`, faults.length === 0, faults.join('; '));
    if (nonce) nonces.add(nonce);
  }
  check('every request gets a nonce of its own', nonces.size === pages.length, `${nonces.size} different nonces in ${pages.length} requests`);
  check('a page carries no validator, so it cannot be answered "not modified" under another nonce', header(home, 'etag') === '' && header(home, 'last-modified') === '', `etag: ${header(home, 'etag')} last-modified: ${header(home, 'last-modified')}`);
}
for (const [file, type] of [
  ['/robots.txt', 'text/plain'],
  ['/sitemap.xml', 'xml'],
  ['/favicon.ico', 'image'],
]) {
  const res = await request(file);
  check(`${file} is served`, res.status === 200 && header(res, 'content-type').includes(type), `${res.status} ${header(res, 'content-type')}`);
}
{
  const script = /src="(\/?main-[A-Za-z0-9_-]{8}\.js)"/.exec(home.text)?.[1];
  const res = script ? await request(script.startsWith('/') ? script : `/${script}`) : { status: 0, headers: {}, text: '' };
  check('the application script is served and may be kept for a year', res.status === 200 && header(res, 'cache-control').includes('immutable') && header(res, 'content-type').includes('javascript'), `${script}: ${res.status} ${header(res, 'cache-control')}`);
}

// ---- Host names ---------------------------------------------------------------
if (direct) {
  // Asked of the gateway itself. From the internet Cloudflare answers for unknown host names before the gateway is reached.
  const other = await request('/', { headers: { host: 'evil.example' } });
  check('another host name gets no answer at all', other.status === 0, `${other.status}`);
  const res = await request('/', { headers: { ...english, host: 'one.webshopify.in' } });
  check('the public host name is served', res.status === 200, `${res.status}`);
  // Shop websites (ADR-049): the gateway knows their hosts whether or not a zone is set; a shop that is not there is a closed 404.
  const zone = tile.WSO_SITES_ZONE || 'sites.invalid';
  for (const page of ['/', '/api/v1/health', '/app']) {
    const shop = await request(page, { headers: { host: `no-such-shop.${zone}` } });
    check(`${page} under a shop's host is that shop's site and nothing of the application`, shop.status === 404 && header(shop, 'content-type').startsWith('text/html') && header(shop, 'content-security-policy').includes("default-src 'none'") && /noindex/.test(shop.text), `${shop.status} ${shop.text.slice(0, 120)}`);
  }
} else {
  const res = await request('/', { headers: english });
  check('the site is reached through Cloudflare', /cloudflare/i.test(header(res, 'server')) && header(res, 'cf-ray') !== '', `server: ${header(res, 'server')} cf-ray: ${header(res, 'cf-ray')}`);
}

// ---- Sign-in round trip (throwaway tiles only) ---------------------------------
if (flag('sign-in')) {
  const phone = `6${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const masked = `${phone.slice(0, 2)}xxxxxx${phone.slice(-2)}`;
  const asked = await request('/api/v1/auth/otp/request', { method: 'POST', body: { phone } });
  const challenge = json(asked);
  check('a sign-in code can be requested', asked.status === 200 && Boolean(challenge?.challengeId), `${asked.status} ${asked.text.slice(0, 160)}`);
  check('the code is passed on by a person and never returned to the page', challenge?.channel === 'operator' && challenge?.devCode === undefined && !/"\d{6}"/.test(asked.text), asked.text.slice(0, 200));
  let code = null;
  for (let attempt = 0; attempt < 10 && !code; attempt += 1) {
    const log = execFileSync('docker', ['compose', '--env-file', path.resolve(root, envFile), '-f', path.resolve(root, 'infra/casaos/docker-compose.yml'), 'logs', '--no-color', '--since', '2m', 'api'], { encoding: 'utf8' });
    code = new RegExp(`One-time code for ${masked}: (\\d{6})`).exec(log)?.[1] ?? null;
    if (!code) await new Promise((r) => setTimeout(r, 500));
  }
  check('the operator finds the code in the API log', Boolean(code), 'no line "One-time code for …" in the last two minutes');
  if (code) {
    const wrong = await request('/api/v1/auth/otp/verify', { method: 'POST', body: { challengeId: challenge.challengeId, code: code === '000000' ? '111111' : '000000' } });
    check('a wrong code is refused', wrong.status === 401, `${wrong.status}`);
    const verified = await request('/api/v1/auth/otp/verify', { method: 'POST', body: { challengeId: challenge.challengeId, code, preferredLanguage: 'ta' } });
    const cookie = [verified.headers['set-cookie'] ?? []].flat().find((c) => c.startsWith('__Host-wso_session=')) ?? '';
    check('the right code signs the person in', verified.status === 200, `${verified.status} ${verified.text.slice(0, 160)}`);
    check('the session cookie belongs to this host only: __Host-, Secure, HttpOnly, SameSite=Lax, Path=/, no Domain', /; Path=\/(;|$)/.test(cookie) && /; HttpOnly/i.test(cookie) && /; Secure/i.test(cookie) && /; SameSite=Lax/i.test(cookie) && !/; Domain=/i.test(cookie), cookie.replace(/=[^;]+/, '=<hidden>'));
    const session = cookie.split(';')[0];
    const me = await request('/api/v1/auth/me', { headers: { cookie: session } });
    check('the cookie opens the application', me.status === 200, `${me.status}`);
    if (tile.WSO_SITES_ZONE) {
      // A shop's website all the way: made, published, and read through the gateway under its own host (ADR-049).
      const slug = `tile-check-${Date.now()}`;
      const shop = { headers: { cookie: session } };
      const made = await request('/api/v1/organisations', { ...shop, method: 'POST', body: { legalName: 'Tile Check', tradeName: 'Tile Check', gstScheme: 'unregistered', ownerName: 'Tile Check', defaultLanguage: 'ta' } });
      const site = json(await request('/api/v1/site', shop));
      const saved = await request('/api/v1/site', { ...shop, method: 'PUT', body: { slug, details: { ...site?.details, address: '1 <b>Main</b> Road' } } });
      const published = await request('/api/v1/site/publish', { ...shop, method: 'POST', body: {} });
      check('a shop publishes its website', made.status === 201 && saved.status === 200 && published.status === 200, `${made.status} ${saved.status} ${published.status} ${published.text.slice(0, 160)}`);
      const host = { headers: { host: `${slug}.${tile.WSO_SITES_ZONE}` } };
      // One white pixel: enough to show that the picture program runs in the image, and that the gateway lets its answer through.
      const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
      const sent = await fetch(new URL('/api/v1/site/picture', base), { method: 'PUT', headers: { cookie: session, 'content-type': 'image/png' }, body: pixel });
      const src = /class="photo" src="(\/p\/[0-9a-f]{32}-s\.webp)"/.exec((await request('/', host)).text)?.[1];
      const picture = src ? await request(src, host) : { status: 0, headers: {} };
      check('a picture is made smaller in the tile and read under the host of the shop', sent.status === 200 && picture.status === 200 && header(picture, 'content-type') === 'image/webp' && /max-age=86400/.test(header(picture, 'cache-control')), `${sent.status} ${src} ${picture.status}`);
      const [ta, en, robotsFile, map, app] = await Promise.all(['/', '/en', '/robots.txt', '/sitemap.xml', '/app'].map((page) => request(page, host)));
      check("a visitor reads it under the shop's own host, in both languages", ta.status === 200 && /<html lang="ta">/.test(ta.text) && en.status === 200 && /<html lang="en">/.test(en.text) && ta.text.includes(`https://${slug}.${tile.WSO_SITES_ZONE}/en`), `${ta.status} ${en.status}`);
      check('what the shop wrote stays words, under a policy that lets nothing run', ta.text.includes('1 &#60;b&#62;Main') && !ta.text.includes('<b>Main') && header(ta, 'content-security-policy').includes("default-src 'none'") && !header(ta, 'content-security-policy').includes('unsafe'), header(ta, 'content-security-policy'));
      check('it is kept for a minute and sets no cookie', header(ta, 'cache-control') === 'public, max-age=60' && !ta.headers['set-cookie'], `${header(ta, 'cache-control')}`);
      check('robots.txt and the sitemap are its own, and the application is not there', robotsFile.status === 200 && map.status === 200 && map.text.includes(slug) && app.status === 404, `${robotsFile.status} ${map.status} ${app.status}`);
      // An item with a picture: sent to the engine with the session the API gave, and read on a page of its own (ADR-054).
      const item = json(await request('/api/v1/catalogue/products', { ...shop, method: 'POST', body: { name: 'Tile item', selling_price: 10, tax_class: 'NIL' } }));
      // Written and read by the engine, under the addresses the API had (ADR-057, ADR-059); a code is given by the API.
      const [readBack, listed, nobody] = await Promise.all([request(`/api/v1/catalogue/products/${item?.id}`, shop), request('/api/v1/catalogue/products?q=tile', shop), request('/api/v1/catalogue/products')]);
      check('an item is written by the API and read by the engine, and by nobody who is not signed in', json(readBack)?.variant?.sellingPrice === 10 && json(listed)?.[0]?.id === item?.id && nobody.status === 401, `${readBack.status} ${listed.status} ${nobody.status}`);
      // The same for its stock, and for what an entry leaves behind (ADR-058).
      const branchId = json(await request('/api/v1/branches', shop))?.branches?.[0]?.id, variantId = item?.variant?.id;
      const entered = await request('/api/v1/inventory/adjustments', { ...shop, method: 'POST', body: { branchId, variantId, reason: 'opening', quantity: 7 } });
      const [levels, ledger, noStock] = await Promise.all([request(`/api/v1/inventory/levels?branchId=${branchId}`, shop), request(`/api/v1/inventory/movements?variantId=${variantId}`, shop), request('/api/v1/inventory/levels')]);
      check('stock is entered through the API and read by the engine, and by nobody who is not signed in', entered.status === 201 && json(levels)?.find?.((l) => l.variantId === variantId)?.onHand === 7 && json(ledger)?.[0]?.qtyText === '+7' && noStock.status === 401, `${entered.status} ${levels.status} ${ledger.status} ${noStock.status}`);
      // Reports and the files made of them come from the engine too (ADR-060).
      const [page, gst, book, stranger] = await Promise.all([request('/api/v1/dashboard', shop), request('/api/v1/reports/gst', shop), request('/api/v1/ledger/day-book/excel', { ...shop, method: 'POST', body: {} }), request('/api/v1/dashboard')]);
      check('reports are read by the engine, and a file is made of one', Array.isArray(json(page)?.stock?.items) && json(gst)?.tables?.length === 5 && Buffer.from(json(book)?.base64 ?? '', 'base64').subarray(0, 2).toString() === 'PK' && stranger.status === 401, `${page.status} ${gst.status} ${book.status} ${stranger.status}`);
      await request('/api/v1/site/items', { ...shop, method: 'PUT', body: { shown: true, all: true } });
      const unknown = await request(`/api/v1/site/gallery/${item?.id}`);
      check('the engine asks the API who somebody is, and refuses a stranger', unknown.status === 401, `${unknown.status} ${unknown.text.slice(0, 120)}`);
      const laid = await fetch(new URL(`/api/v1/site/gallery/${item?.id}`, base), { method: 'POST', headers: { cookie: session, 'content-type': 'image/png' }, body: pixel });
      const key = (await laid.json().catch(() => null))?.pictures?.[0]?.key;
      const own = await request(`/ta/item/${key}`, host);
      check('a picture of an item is kept by the engine, and the item has a page of its own', laid.status === 200 && own.status === 200 && own.text.includes(`/p/${key}-l.webp`) && own.text.includes('Tile item'), `${laid.status} ${key} ${own.status}`);
      // An order through the gateway: chosen, looked at, sent, and seen by the shop (ADR-055).
      // Orders only with all said that the law asks of such a site, and published (ADR-061).
      const early = await request('/api/v1/site/orders/open', { ...shop, method: 'POST', body: { open: true } });
      const stood = json(await request('/api/v1/site', shop));
      await request('/api/v1/site', { ...shop, method: 'PUT', body: { slug: stood?.slug, details: { ...stood?.details, address: '1 Main Road', phone: '9876543210', legalName: 'Tile', email: 'tile@example.in', officerName: 'Tile', officerRole: 'Owner', officerPhone: '9876543210', returns: 'Within 3 days.' } } });
      await request('/api/v1/site/publish', { ...shop, method: 'POST' });
      const opened = await request('/api/v1/site/orders/open', { ...shop, method: 'POST', body: { open: true } });
      const complaining = await request('/ta/complaint', host);
      const said = await request('/ta/complaint', { ...host, method: 'POST', form: `once=${/name="once" value="([0-9a-f]{32})"/.exec(complaining.text)?.[1]}&message=tile&name=Tile&phone=9876543210` });
      const complaints = json(await request('/api/v1/site/complaints', shop));
      check('a site says who sells before it takes orders, and a complaint reaches the shop', early.status === 409 && opened.status === 200 && said.status === 303 && complaints?.complaints?.[0]?.message === 'tile', `${early.status} ${opened.status} ${complaining.status} ${said.status}`);
      const choosing = await request('/ta/order', host);
      const line = /name="(q\.[0-9a-f-]{36})"/.exec(choosing.text)?.[1];
      const looked = await request('/ta/order', { ...host, method: 'POST', form: `step=look&${line}=2` });
      const once = /name="once" value="([0-9a-f]{32})"/.exec(looked.text)?.[1];
      const ordered = await request('/ta/order', { ...host, method: 'POST', form: `step=send&${line}=2&once=${once}&name=Tile&phone=9876543210` });
      const stands = await request(header(ordered, 'location') || '/none', host);
      const orders = json(await request('/api/v1/site/orders', shop));
      check('a visitor orders, and the shop has the order at the price of the bill', ordered.status === 303 && stands.status === 200 && orders?.orders?.[0]?.total === 20 && orders.orders[0].name === 'Tile', `${choosing.status} ${looked.status} ${ordered.status} ${stands.status} ${JSON.stringify(orders).slice(0, 160)}`);
      // A visitor reports it: the form and the answer come from the engine (ADR-052, ADR-053).
      const form = await request('/ta/report', host);
      check('a visitor can report the website, on a page under a policy that lets nothing run', form.status === 200 && /<form method="post" action="\/ta\/report">/.test(form.text) && header(form, 'content-security-policy').includes("default-src 'none'"), `${form.status}`);
      const reported = await fetch(new URL('/ta/report', base), { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'reason=false&message=tile+check' }).then((r) => r.status, () => 0);
      check('no other host takes a report', reported !== 303, `${reported}`);
      const reportTo = await request('/ta/report', { ...host, method: 'POST', form: 'reason=false&message=tile+check' });
      check('the report arrives', reportTo.status === 303 && header(reportTo, 'location') === '/ta/report/sent', `${reportTo.status} ${header(reportTo, 'location')}`);
      const operator = (...words) => execFileSync('docker', ['compose', '--env-file', path.resolve(root, envFile), '-f', path.resolve(root, 'infra/casaos/docker-compose.yml'), 'run', '--rm', '--no-deps', 'operator', ...words], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      const waiting = operator('reports');
      check("the platform's people read it on the server", waiting.includes(slug) && waiting.includes('tile check'), waiting.slice(0, 300));
      operator('site-close', slug, 'closed by the check of the tile');
      const closed = await request('/', host);
      check('and take the website down', closed.status === 404, `${closed.status}`);
      const under = await request('/api/v1/site-page/root', { headers: english });
      check("the shop's page is not served under the application's own host", under.status === 404, `${under.status}`);
    }
    const out = await request('/api/v1/auth/logout', { method: 'POST', headers: { cookie: session } });
    const after = await request('/api/v1/auth/me', { headers: { cookie: session } });
    check('signing out ends the session on the server', out.status === 204 && after.status === 401, `logout ${out.status}, then ${after.status}`);
  }
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(Math.min(failures, 100));
