#!/usr/bin/env node
/**
 * The machine-checked part of the security baseline (Docs/Operations/Security-Baseline.md).
 * Every check carries the number of the item it proves and prints PASS or FAIL; the exit
 * code is the number of failures. Choose what to check:
 *
 *   node scripts/security/baseline.mjs --repo                    the repository itself: no network, no database
 *   node scripts/security/baseline.mjs --bundle                  what the browser downloads (after the web build)
 *   node scripts/security/baseline.mjs --database                a migrated database (DATABASE_OWNER_URL)
 *   node scripts/security/baseline.mjs --tile --env-file <f>     a running tile: its containers and its settings file (reads only)
 *   node scripts/security/baseline.mjs --limits --env-file <f>   the gateway's limits, by sending a burst of refused requests;
 *                                                                refused for the production tile
 *
 * Items that are proved elsewhere (the API's tests, the tile's own checks, the dependency
 * audit) are named in the document with the place that proves them. Nothing here writes
 * to a database, and nothing prints a secret: a finding names the file and the line only.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const read = (file) => readFileSync(path.join(root, file), 'utf8');

let failures = 0;
let passes = 0;
function check(item, name, ok, detail = '') {
  if (ok) passes += 1;
  else failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${item}  ${name}${!ok && detail ? `\n            ${detail}` : ''}`);
}
const note = (item, text) => console.log(`NOTE  ${item}  ${text}`);

/** The word a page carries where its nonce goes; the gateway writes the real value in its place (ADR-016). */
const PLACEHOLDER = 'WSO_CSP_NONCE_PLACEHOLDER';

/** Shapes of secrets that must never be in the repository or in what the browser downloads. */
const SECRET_SHAPES = [
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['an AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['a Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ['a live payment key', /\b(?:sk_live_[A-Za-z0-9]{16,}|rzp_live_[A-Za-z0-9]{10,})\b/],
  ['an Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['a Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['a signed token (JWT)', /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/],
  ['a Cloudflare Tunnel token', /\beyJhIjoi[A-Za-z0-9+/=_-]{40,}/],
];
const BINARY = /\.(?:png|jpe?g|webp|avif|ico|gif|woff2?|ttf|otf|pdf|zip|gz|enc|dump|mp4|webm)$/i;

// ---- The repository ----------------------------------------------------------------
if (flag('repo')) {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);

  // SB-27: settings files with real values are never in Git; only the examples are.
  const settingsFiles = tracked.filter((f) => /(^|\/)\.env($|\.)/.test(f));
  const real = settingsFiles.filter((f) => !f.endsWith('.example'));
  check('SB-27', 'no settings file with real values is in Git (only the examples are)', real.length === 0 && settingsFiles.length > 0, real.join(', ') || 'no example settings file found: the check looked at nothing');
  for (const ignored of ['.env', 'infra/casaos/.env', 'infra/casaos/.env.staging']) {
    let isIgnored = true;
    try {
      execFileSync('git', ['check-ignore', '-q', ignored], { cwd: root });
    } catch {
      isIgnored = false;
    }
    check('SB-27', `Git ignores ${ignored}`, isIgnored);
  }

  // SB-28: nothing in Git has the shape of a secret.
  const found = [];
  let scanned = 0;
  for (const file of tracked) {
    if (BINARY.test(file)) continue;
    let text;
    try {
      text = read(file);
    } catch {
      continue;
    }
    scanned += 1;
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      for (const [what, shape] of SECRET_SHAPES) if (shape.test(line)) found.push(`${file}:${i + 1} looks like ${what}`);
      // A setting that is a secret by its name, given a value that is not a stand-in.
      if (/(^|\/)(\.env[^/]*|[^/]*\.ya?ml|Dockerfile[^/]*)$/.test(file)) {
        const m = /^\s*-?\s*([A-Z][A-Z0-9_]*(?:SECRET|PASSWORD|PASSPHRASE|TOKEN|API_KEY|PRIVATE_KEY)[A-Z0-9_]*)\s*[:=]\s*(.*)$/.exec(line);
        const given = m ? m[2].trim().replace(/^['"]|['"]$/g, '') : '';
        const standIn = given === '' || /\$\{|\$[A-Z(]|^<|change|example|placeholder|dev\b|_dev|ci-only|not-for-production|test|x{4,}/i.test(given);
        if (m && !standIn) found.push(`${file}:${i + 1} gives ${m[1]} a value`);
      }
    });
  }
  check('SB-28', `nothing in Git has the shape of a secret (${scanned} text files read)`, found.length === 0 && scanned > 100, found.slice(0, 12).join('\n            '));

  // SB-17: the browser suite tests the real policy, because the development server sends the gateway's own.
  const gateway = read('infra/gateway/web-headers.inc.template');
  const policy = /add_header Content-Security-Policy "([^"]+)" always;/.exec(gateway)?.[1] ?? '';
  const devPolicy = JSON.parse(read('apps/admin-web/project.json')).targets?.serve?.options?.headers?.['Content-Security-Policy'] ?? '';
  check('SB-11', "the gateway's content policy names a nonce for scripts and for styles and allows nothing unsafe", /script-src 'self' 'nonce-\$request_id'/.test(policy) && /style-src 'self' 'nonce-\$request_id'/.test(policy) && !/unsafe-/.test(policy) && /default-src 'self'/.test(policy) && /frame-ancestors 'none'/.test(policy) && /object-src 'none'/.test(policy) && /base-uri 'self'/.test(policy) && /form-action 'self'/.test(policy), policy);
  check('SB-11', 'the gateway writes the nonce into each page, and the page names where it goes', gateway.includes(`sub_filter '${PLACEHOLDER}' $request_id;`) && gateway.includes('sub_filter_once off;') && read('apps/admin-web/src/index.html').includes(`ngCspNonce="${PLACEHOLDER}"`));
  check('SB-17', "the development server sends the gateway's own policy, so the browser suite runs under it", policy !== '' && devPolicy === policy.replaceAll('$request_id', PLACEHOLDER), `gateway: ${policy}\n            development: ${devPolicy}`);

  // SB-18: nothing in the screens needs what the policy forbids.
  const walk = (dir, out = []) => {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, out);
      else if (/\.(ts|html)$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  const screens = ['apps/admin-web/src/app', 'apps/sites-web/src/app', 'libs/shared/ui/src'].flatMap((dir) => walk(path.join(root, dir)));
  const forbidden = [
    ['a style attribute in a template', /\sstyle="/],
    ['a style on the host element', /host:\s*\{[^}]*\bstyle\b/],
    ['an event handler written as an attribute', /\son(?:click|load|error|change|submit|input|focus|blur|key\w+|mouse\w+)="/],
    ['a bypass of the sanitiser', /bypassSecurityTrust/],
    ['markup written as a string', /\[innerHTML\]|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML/],
    ['code built from a string', /\beval\(|new Function\(/],
  ];
  const offences = [];
  for (const file of screens) {
    const text = readFileSync(file, 'utf8');
    // A page written into a frame (the preview of a shop's website) is shut in: an empty sandbox, no more and no less.
    if (/srcdoc/.test(text) && (/\[srcdoc\]/.test(text) || [...text.matchAll(/<iframe\b[^>]*>/g)].some(([tag]) => !/\ssandbox=""/.test(tag)))) offences.push(`${path.relative(root, file)} a written frame without an empty sandbox`);
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        for (const [what, shape] of forbidden) if (shape.test(line)) offences.push(`${path.relative(root, file)}:${i + 1} ${what}`);
      });
  }
  check('SB-18', `no screen needs what the content policy forbids (${screens.length} files read)`, offences.length === 0 && screens.length > 20, offences.slice(0, 12).join('\n            '));
}

// ---- What the browser downloads ----------------------------------------------------
if (flag('bundle')) {
  const dir = path.join(root, value('dir', 'dist/apps/admin-web/browser'));
  const files = [];
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  if (existsSync(dir)) walk(dir);
  const serverOnly = [
    ['the name of a server setting', /\b(?:DATABASE_URL|DATABASE_OWNER_URL|AUTH_SECRET|BACKUP_PASSPHRASE|WSO_APP_DB_PASSWORD|WSO_AUTH_SECRET|POSTGRES_PASSWORD)\b/],
    ['a database address', /\bpostgres(?:ql)?:\/\//],
    ...SECRET_SHAPES,
  ];
  const found = [];
  let scanned = 0;
  for (const file of files) {
    if (BINARY.test(file)) continue;
    scanned += 1;
    const text = readFileSync(file, 'utf8');
    for (const [what, shape] of serverOnly) if (shape.test(text)) found.push(`${path.relative(root, file)} holds ${what}`);
  }
  check('SB-30', `nothing the browser downloads names a server setting or holds a secret (${scanned} files read)`, found.length === 0 && scanned > 10, found.slice(0, 12).join('\n            ') || `${dir} is missing or empty: build the web application first`);
  const maps = files.filter((f) => f.endsWith('.map'));
  check('SB-30', 'no source map is served with the application', maps.length === 0 && files.length > 0, maps.slice(0, 5).map((f) => path.relative(root, f)).join(', '));
  const pages = files.filter((f) => f.endsWith('.html'));
  const unmarked = pages.filter((f) => !readFileSync(f, 'utf8').includes(`ngCspNonce="${PLACEHOLDER}"`) && !readFileSync(f, 'utf8').includes(`ngcspnonce="${PLACEHOLDER}"`));
  check('SB-11', `every built page names where its nonce goes (${pages.length} pages)`, pages.length > 0 && unmarked.length === 0, unmarked.map((f) => path.relative(root, f)).join(', '));
}

// ---- The database -------------------------------------------------------------------
if (flag('database')) {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) {
    check('SB-01', 'the database can be read', false, 'DATABASE_OWNER_URL is not set');
  } else {
    const { default: pg } = await import('pg');
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      const APP = 'wso_app';
      /** Tables that belong to no single shop. Each needs its reason written in the document (SB-02). */
      const PLATFORM = new Map([
        ['core.user', 'a person, who may work in several shops'],
        ['core.session', 'a signed-in person, found by a secret before any shop is selected'],
        ['core.otp_challenge', 'a sign-in code, asked for before the person is known'],
        ['core.plan', 'the plans on offer: the same for every shop, read-only to the application'],
        ['core.plan_entitlement', 'what each plan includes: read-only to the application'],
        ['core.plan_price', 'what each plan costs: read-only to the application'],
        ['core.role_permission', 'what each role may do: read-only to the application'],
        ['public.schema_migrations', 'the list of applied migrations: no access for the application'],
      ]);
      const READ_ONLY = ['core.plan', 'core.plan_entitlement', 'core.plan_price', 'core.role_permission'];
      /** History the application may add to and never rewrite. A new table of this kind is added here and in the document (SB-04). */
      const HISTORY = [
        'core.audit_log',
        'inventory.stock_movement',
        'purchase.purchase_bill',
        'purchase.purchase_line',
        'purchase.goods_receipt',
        'purchase.purchase_return',
        'purchase.purchase_return_line',
        'purchase.supplier_payment',
        'purchase.supplier_ledger_entry',
        'sales.bill',
        'sales.bill_line',
        'sales.bill_payment',
        'sales.counter_message',
        'sales.shift',
        'sales.cash_move',
        'sales.credit_note',
        'sales.credit_line',
        'crm.kadan_entry',
      ];
      const NEVER_DELETED = ['purchase.supplier', 'inventory.batch', 'inventory.batch_stock', 'core.branch', 'inventory.transfer', 'inventory.transfer_line', 'catalogue.barcode_scheme', 'crm.customer', 'sales.bill_share', 'ledger.expense', 'ledger.move_set_aside', 'core.export_ticket'];

      const tables = (
        await client.query(
          `SELECT n.nspname || '.' || c.relname AS name, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
                  (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
                  has_table_privilege($1, c.oid, 'SELECT') AS can_select, has_table_privilege($1, c.oid, 'INSERT') AS can_insert,
                  has_table_privilege($1, c.oid, 'UPDATE') AS can_update, has_table_privilege($1, c.oid, 'DELETE') AS can_delete,
                  has_table_privilege($1, c.oid, 'TRUNCATE') AS can_truncate,
                  (SELECT rolname FROM pg_roles r WHERE r.oid = c.relowner) AS owner
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE c.relkind IN ('r', 'p') AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%'
            ORDER BY 1`,
          [APP],
        )
      ).rows;
      const byName = new Map(tables.map((t) => [t.name, t]));

      // SB-01 and SB-02: a shop's rows are fenced in the database itself; what is not fenced is on a short named list.
      const open = tables.filter((t) => !(t.rls && t.forced && t.policies > 0));
      const unexplained = open.filter((t) => !PLATFORM.has(t.name));
      check('SB-01', `every table that holds a shop's data enforces row-level security, for the table's owner too (${tables.length - open.length} tables)`, unexplained.length === 0 && tables.length - open.length > 20, unexplained.map((t) => t.name).join(', '));
      const gone = [...PLATFORM.keys()].filter((name) => !byName.has(name));
      const fencedAnyway = [...PLATFORM.keys()].filter((name) => byName.get(name)?.rls);
      check('SB-02', `the tables that belong to no single shop are exactly the ${PLATFORM.size} named ones`, open.length === PLATFORM.size && gone.length === 0 && fencedAnyway.length === 0, `not fenced: ${open.map((t) => t.name).join(', ')}`);
      const writable = READ_ONLY.filter((name) => {
        const t = byName.get(name);
        return !t || t.can_insert || t.can_update || t.can_delete;
      });
      check('SB-02', 'the application can only read the plans, their prices and the roles', writable.length === 0, writable.join(', '));
      const migrations = byName.get('public.schema_migrations');
      check('SB-02', 'the application cannot touch the list of applied migrations', Boolean(migrations) && !migrations.can_select && !migrations.can_insert && !migrations.can_update && !migrations.can_delete);

      // SB-03: the application's database role is an ordinary one.
      const [role] = (await client.query('SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication FROM pg_roles WHERE rolname = $1', [APP])).rows;
      check('SB-03', "the application's database role cannot bypass row-level security, create roles or databases, or replicate", Boolean(role) && !role.rolsuper && !role.rolbypassrls && !role.rolcreatedb && !role.rolcreaterole && !role.rolreplication, JSON.stringify(role ?? 'role not found'));
      const owned = tables.filter((t) => t.owner === APP);
      const truncatable = tables.filter((t) => t.can_truncate);
      check('SB-03', 'that role owns no table and can empty none', owned.length === 0 && truncatable.length === 0, [...owned, ...truncatable].map((t) => t.name).join(', '));
      const toPublic = (await client.query(`SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE grantee = 'PUBLIC' AND table_schema <> 'information_schema' AND table_schema NOT LIKE 'pg\\_%'`)).rows[0].n;
      check('SB-03', 'no table is open to every database role', toPublic === 0, `${toPublic} grants to PUBLIC`);

      // SB-04: history cannot be rewritten by the application.
      const rewritable = HISTORY.filter((name) => {
        const t = byName.get(name);
        return !t || t.can_update || t.can_delete || !t.can_insert;
      });
      check('SB-04', `the application can add to history and never change or delete it (${HISTORY.length} tables: audit log, stock ledger, purchase documents, bills of the counters)`, rewritable.length === 0, rewritable.join(', '));
      const deletable = NEVER_DELETED.filter((name) => byName.get(name)?.can_delete !== false);
      check('SB-04', 'a supplier, a batch, a batch\'s stock figure, a branch, a transfer with its lines and a shop\'s barcode scheme can be changed and never deleted', deletable.length === 0, deletable.join(', '));
      const billColumns = (
        await client.query(
          `SELECT a.attname AS name FROM pg_attribute a WHERE a.attrelid = 'purchase.purchase_bill'::regclass AND a.attnum > 0 AND NOT a.attisdropped
              AND has_column_privilege($1, a.attrelid, a.attnum, 'UPDATE') ORDER BY 1`,
          [APP],
        )
      ).rows.map((r) => r.name);
      check('SB-04', 'on a purchase bill the application can write the cancellation and nothing else', billColumns.join(',') === 'cancel_reason,cancelled_at,cancelled_by', `updatable: ${billColumns.join(', ')}`);

      // SB-04, stock counts: the application may write a count and its lines while it is open, so finality is two triggers.
      const guards = (
        await client.query(
          `SELECT c.relname::text AS tbl, t.tgname::text AS name, t.tgenabled::text AS enabled
             FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
            WHERE NOT t.tgisinternal AND c.relnamespace = 'inventory'::regnamespace AND c.relname IN ('stock_count', 'stock_count_line', 'transfer', 'transfer_line')`,
        )
      ).rows;
      const guarded = (table, name) => guards.some((g) => g.tbl === table && g.name === name && g.enabled === 'O');
      check(
        'SB-04',
        'a stock count that is posted or cancelled cannot be changed, nor its lines (two triggers, both on)',
        guarded('stock_count', 'stock_count_is_final') && guarded('stock_count_line', 'stock_count_line_needs_open_count') && byName.get('inventory.stock_count')?.can_delete === false,
        JSON.stringify(guards),
      );
      // SB-04, transfers: the application writes a transfer when it is sent and its end when it is received or cancelled; after that it is final.
      check(
        'SB-04',
        'a transfer that is received or cancelled cannot be changed, and a line keeps what was sent (two triggers, both on)',
        guarded('transfer', 'transfer_is_final') && guarded('transfer_line', 'transfer_line_follows_its_transfer'),
        JSON.stringify(guards),
      );

      // SB-39: a foreign key is checked without row-level security, so a reference to a batch carries the shop and the item itself.
      const batchRefs = (
        await client.query(
          `SELECT c.conrelid::regclass::text AS tbl, c.conname::text AS name,
                  (SELECT array_agg(a.attname::text) FROM unnest(c.conkey) k JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k) AS cols
             FROM pg_constraint c WHERE c.contype = 'f' AND c.confrelid = 'inventory.batch'::regclass ORDER BY 1`,
        )
      ).rows;
      const loose = batchRefs.filter((r) => !(r.cols.includes('org_id') && r.cols.includes('variant_id')));
      check('SB-39', `a row that names a batch names its shop and its item with it (${batchRefs.length} tables refer to a batch)`, batchRefs.length >= 4 && loose.length === 0, loose.map((r) => `${r.tbl} (${r.name})`).join(', '));

      // SB-40: bill numbers start with the branch's prefix and go on with the counter's code, with nothing between them.
      // Two branches of a shop must not share a prefix, and none may begin with another's (migration 0012, ADR-019).
      const prefix = (
        await client.query(
          `SELECT (SELECT count(*)::int FROM pg_indexes WHERE schemaname = 'core' AND tablename = 'branch' AND indexname = 'branch_org_invoice_prefix_uq' AND indexdef LIKE 'CREATE UNIQUE INDEX%(org_id, invoice_prefix)') AS uniq,
                  (SELECT count(*)::int FROM pg_constraint WHERE conrelid = 'core.branch'::regclass AND conname = 'branch_invoice_prefix_ck' AND contype = 'c' AND convalidated) AS format,
                  (SELECT count(*)::int FROM pg_trigger WHERE tgrelid = 'core.branch'::regclass AND tgname = 'branch_prefix_is_distinct' AND NOT tgisinternal AND tgenabled = 'O') AS distinct_on,
                  (SELECT count(*)::int FROM core.branch a JOIN core.branch b ON b.org_id = a.org_id AND b.id <> a.id AND starts_with(a.invoice_prefix, b.invoice_prefix)) AS clashes`,
        )
      ).rows[0];
      check(
        'SB-40',
        'two branches of a shop cannot have bill prefixes that read alike: unique in the shop, two or three capitals or digits, and none the beginning of another (an index, a check and a trigger, all on; no such pair in the data)',
        prefix.uniq === 1 && prefix.format === 1 && prefix.distinct_on === 1 && prefix.clashes === 0,
        JSON.stringify(prefix),
      );

      // SB-42: the numbers a shop makes up for its items and its weighed goods stay under the prefixes GS1 keeps for
      // that (04, 02, 20 to 29), so that none is ever made under a prefix licensed to someone, India's 890 among them
      // (migration 0014, ADR-021). An item's scale code belongs to one item in the shop.
      const scheme = (
        await client.query(
          `SELECT (SELECT count(*)::int FROM pg_constraint WHERE conrelid = 'catalogue.barcode_scheme'::regclass AND contype = 'c' AND convalidated
                     AND conname IN ('barcode_scheme_item_prefix_ck', 'barcode_scheme_weighed_prefix_ck', 'barcode_scheme_layout_ck', 'barcode_scheme_decimals_ck')) AS checks,
                  (SELECT count(*)::int FROM pg_indexes WHERE schemaname = 'catalogue' AND tablename = 'variant' AND indexname = 'variant_org_scale_code_uq' AND indexdef LIKE 'CREATE UNIQUE INDEX%(org_id, scale_code)%') AS one_item,
                  (SELECT count(*)::int FROM catalogue.barcode_scheme
                    WHERE item_prefix !~ '^(02|04|2[0-9])$' OR (weighed_prefix IS NOT NULL AND (weighed_prefix !~ '^(02|2[0-9])$' OR weighed_prefix = item_prefix))) AS outside`,
        )
      ).rows[0];
      check(
        'SB-42',
        'a shop\'s own barcodes start with 04, 02 or 20 to 29 and with nothing else, the two kinds apart; a scale code belongs to one item (four checks and an index, all in place; no scheme in the data outside them)',
        scheme.checks === 4 && scheme.one_item === 1 && scheme.outside === 0,
        JSON.stringify(scheme),
      );
    } finally {
      await client.end();
    }
  }
}

// ---- A running tile ------------------------------------------------------------------
if (flag('tile') || flag('limits')) {
  const envFile = path.resolve(root, value('env-file', 'infra/casaos/.env'));
  const settings = existsSync(envFile)
    ? Object.fromEntries(
        readFileSync(envFile, 'utf8')
          .split('\n')
          .filter((line) => /^WSO_(APP_ID|GATEWAY_PORT|PUBLIC_HOST)=/.test(line))
          .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]),
      )
    : {};
  const id = settings.WSO_APP_ID || 'webshopify-one';
  const port = Number(settings.WSO_GATEWAY_PORT || 4090);
  const host = settings.WSO_PUBLIC_HOST || 'one.webshopify.in';
  const production = id === 'webshopify-one';
  // The limits are proved by a burst of requests. Never against the production tile: the same
  // files are proved on every change in CI, on a tile that nobody uses.
  if (flag('limits') && production) {
    console.error('Refused: --limits sends a burst of requests and is not run against the production tile. Name a throwaway tile with --env-file.');
    process.exit(2);
  }

  if (flag('tile')) {
  // SB-29: the settings file, which holds the tile's secrets, is its owner's alone.
  const mode = existsSync(envFile) ? (statSync(envFile).mode & 0o777).toString(8) : 'missing';
  check('SB-29', "the tile's settings file can be read by its owner only", mode === '600', `${path.relative(root, envFile)} has mode ${mode}`);

  const docker = (argv) => execFileSync('docker', argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const compose = ['compose', '--env-file', envFile, '-f', path.join(root, 'infra/casaos/docker-compose.yml')];
  const containers = {};
  for (const service of ['gateway', 'web', 'api', 'engine', 'postgres', 'backup']) {
    const cid = docker([...compose, 'ps', '-q', service]).trim().split('\n')[0];
    containers[service] = cid ? JSON.parse(docker(['inspect', cid]))[0] : null;
  }
  const running = Object.entries(containers).filter(([, c]) => c?.State?.Running);
  check('SB-22', 'the tile is running: gateway, web, API, engine, PostgreSQL and backup', running.length === 6, `running: ${running.map(([s]) => s).join(', ') || 'none'}`);
  if (running.length === 6) {
    const bindings = (c) => Object.values(c.HostConfig.PortBindings ?? {}).flat().filter(Boolean);
    const published = Object.entries(containers).filter(([, c]) => bindings(c).length > 0).map(([s]) => s);
    const gatewayPorts = bindings(containers.gateway);
    check('SB-22', "only the gateway publishes a port, and only on the server's own address", published.join(',') === 'gateway' && gatewayPorts.length > 0 && gatewayPorts.every((b) => b.HostIp === '127.0.0.1'), `published by: ${published.join(', ')}; ${JSON.stringify(gatewayPorts)}`);

    // SB-23: the database is on a network of its own, with no way out and no port on the server.
    const networksOf = (c) => Object.keys(c.NetworkSettings.Networks ?? {});
    const dbNetworks = networksOf(containers.postgres);
    const internal = dbNetworks.every((name) => JSON.parse(docker(['network', 'inspect', name]))[0].Internal === true);
    check('SB-23', 'PostgreSQL has no port on the server and sits on a network with no way out', bindings(containers.postgres).length === 0 && dbNetworks.length === 1 && internal, `networks: ${dbNetworks.join(', ')}`);
    const onEdge = Object.entries(containers).filter(([, c]) => networksOf(c).length > 1).map(([s]) => s);
    check('SB-23', "only the gateway is also on the tunnel's network", onEdge.join(',') === 'gateway', `on more than one network: ${onEdge.join(', ')}`);

    // SB-24: each program runs with no more than it needs, on a file system it cannot change.
    const hardened = (c) => c.HostConfig.ReadonlyRootfs === true && (c.HostConfig.CapDrop ?? []).map((x) => x.toUpperCase()).includes('ALL') && (c.HostConfig.SecurityOpt ?? []).some((o) => o.startsWith('no-new-privileges')) && c.HostConfig.Privileged === false;
    const added = (c) => (c.HostConfig.CapAdd ?? []).map((x) => x.toUpperCase().replace(/^CAP_/, '')).sort().join(',');
    const state = (c) => `user "${c.Config.User ?? ''}", read-only ${c.HostConfig.ReadonlyRootfs}, dropped ${JSON.stringify(c.HostConfig.CapDrop)}, added ${JSON.stringify(c.HostConfig.CapAdd)}, ${JSON.stringify(c.HostConfig.SecurityOpt)}`;
    for (const service of ['api', 'engine', 'web']) {
      const c = containers[service];
      const user = c.Config.User ?? '';
      check('SB-24', `${service} runs as an unprivileged user on a read-only file system, with every capability dropped`, user !== '' && user !== 'root' && !/^0(:|$)/.test(user) && hardened(c) && added(c) === '', state(c));
    }
    // The gateway is the one container a visitor's request reaches. Its master process starts as root, as
    // NGINX needs, with four capabilities and nothing else; the workers that handle requests are unprivileged.
    check('SB-24', 'the gateway has a read-only file system and only the four capabilities NGINX needs to listen and to drop to its unprivileged workers', hardened(containers.gateway) && added(containers.gateway) === 'CHOWN,NET_BIND_SERVICE,SETGID,SETUID', state(containers.gateway));
    // The backup service writes into a folder of the server, whoever owns it there: one capability for that, and no other.
    check('SB-24', 'the backup service has a read-only file system and one capability only (to write into the backup folder)', hardened(containers.backup) && added(containers.backup) === 'DAC_OVERRIDE', state(containers.backup));
    if ((containers.backup.Config.User ?? '') === '') note('SB-24', 'the backup service runs as root inside its container (known gap, ISS-041): it needs the backup folder handed to an unprivileged user on the server first');
    check('SB-24', 'PostgreSQL cannot gain privileges it was not started with', (containers.postgres.HostConfig.SecurityOpt ?? []).some((o) => o.startsWith('no-new-privileges')) && containers.postgres.HostConfig.Privileged === false, state(containers.postgres));
    const privileged = Object.entries(containers).filter(([, c]) => c.HostConfig.Privileged || (c.HostConfig.Binds ?? []).some((b) => b.includes('docker.sock'))).map(([s]) => s);
    check('SB-24', 'no container is privileged or holds the Docker socket', privileged.length === 0, privileged.join(', '));

    // SB-25 and SB-26: what the API and the web server are given, by name; values are never printed.
    const envOf = (c) => Object.fromEntries((c.Config.Env ?? []).map((e) => [e.slice(0, e.indexOf('=')), e.slice(e.indexOf('=') + 1)]));
    const api = envOf(containers.api);
    const web = envOf(containers.web);
    /** Who the API signs in to the database as. Only the name is read; the address is never printed. */
    const userOf = (address) => {
      try {
        return new URL(address ?? '').username;
      } catch {
        return 'unreadable';
      }
    };
    const dbUser = userOf(api.DATABASE_URL);
    const ownerOnly = ['DATABASE_OWNER_URL', 'POSTGRES_PASSWORD', 'BACKUP_PASSPHRASE', 'WSO_OWNER_DB_PASSWORD'];
    const apiHolds = ownerOnly.filter((name) => name in api);
    check('SB-25', "the API signs in to the database as the application role and holds neither the owner's password nor the backup passphrase", dbUser === 'wso_app' && apiHolds.length === 0, `database user "${dbUser}"; also given: ${apiHolds.join(', ') || 'nothing'}`);
    const engine = envOf(containers.engine);
    const engineHolds = Object.keys(engine).filter((name) => ownerOnly.includes(name) || /SECRET|PASSPHRASE|TOKEN/.test(name));
    check('SB-25', "the engine signs in to the database as the application role and is given no other secret", userOf(engine.DATABASE_URL) === 'wso_app' && engineHolds.length === 0, `database user "${userOf(engine.DATABASE_URL)}"; also given: ${engineHolds.join(', ') || 'nothing'}`);
    const webSecrets = Object.keys(web).filter((name) => /SECRET|PASSWORD|PASSPHRASE|TOKEN|DATABASE/.test(name));
    check('SB-25', 'the web server is given no secret and no database address', webSecrets.length === 0, webSecrets.join(', '));
    check('SB-26', 'the API runs with its production switches: no development sign-in codes, no test payments', api.NODE_ENV === 'production' && api.OTP_PROVIDER !== 'console' && Boolean(api.OTP_PROVIDER) && api.PAYMENT_PROVIDER !== 'test' && api.TENANT_SOURCE !== 'dev-headers', `NODE_ENV=${api.NODE_ENV} OTP_PROVIDER=${api.OTP_PROVIDER} PAYMENT_PROVIDER=${api.PAYMENT_PROVIDER ?? ''} TENANT_SOURCE=${api.TENANT_SOURCE ?? ''}`);
  }

  }

  // SB-20 and SB-21: the gateway's limits.
  if (flag('limits')) {
    const send = (pathname, body) =>
      new Promise((resolve) => {
        const req = http.request({ host: '127.0.0.1', port, path: pathname, method: 'POST', headers: { host, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }, timeout: 15000 }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('timeout', () => req.destroy(new Error('timeout')));
        req.on('error', (error) => resolve({ status: 0, headers: {}, text: String(error.message) }));
        req.end(body);
      });
    // A body larger than the gateway accepts is refused before it reaches the API.
    const big = await send('/api/v1/auth/otp/request', JSON.stringify({ phone: '0'.repeat(3 * 1024 * 1024) }));
    check('SB-21', 'a request body over 2 MB is refused at the gateway', big.status === 413, `answered ${big.status}`);
    // Forty requests for a sign-in code at once, none of them valid: the first few reach the API, the rest are turned away.
    const answers = await Promise.all(Array.from({ length: 40 }, () => send('/api/v1/auth/otp/request', '{}')));
    const refusedByApi = answers.filter((a) => a.status === 400).length;
    const limited = answers.filter((a) => a.status === 429);
    const plain = limited.every((a) => a.headers['retry-after'] === '60' && /Too many requests/.test(a.text) && String(a.headers['content-type']).includes('json'));
    check('SB-20', 'requests for sign-in codes are limited per address: a burst is let through, the rest are told to wait a minute', refusedByApi >= 1 && refusedByApi <= 12 && limited.length >= 25 && plain && refusedByApi + limited.length === 40, `${refusedByApi} reached the API, ${limited.length} were limited, of 40`);
    note('SB-20', `of 40 requests at once, ${refusedByApi} reached the API and ${limited.length} were told to wait`);
  }
}

if (!['repo', 'bundle', 'database', 'tile', 'limits'].some(flag)) {
  console.error('Choose what to check: --repo, --bundle, --database, --tile --env-file <file>, --limits --env-file <file>. See the top of this file.');
  process.exit(2);
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(Math.min(failures, 100));
