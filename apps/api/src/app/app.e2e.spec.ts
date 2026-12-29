/**
 * API end-to-end suite against a migrated PostgreSQL (DATABASE_URL set):
 * sign-in by OTP, organisation signup, organisation selection, terminal
 * registration and device access, and cross-tenant refusal through the real
 * HTTP layer (Fastify inject). Skipped when no database is configured.
 */
import cookie from '@fastify/cookie';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { auditLog, createDb, withTenant } from '@webshopify-one/core';
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fastifyOptions, installRequestHooks } from './observability/fastify-setup';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('API end to end', () => {
  let app: NestFastifyApplication;
  /** Every log line the API writes during the suite, for the observability assertions. */
  const logLines: string[] = [];
  const logSink = new Writable({
    write(chunk, _encoding, callback) {
      logLines.push(...chunk.toString().split('\n').filter(Boolean));
      callback();
    },
  });
  const suffix = String(Date.now()).slice(-8);
  const phoneA = `9${suffix}0`.slice(0, 10).padEnd(10, '1');
  const phoneB = `8${suffix}0`.slice(0, 10).padEnd(10, '2');

  type Json = Record<string, unknown>;
  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await app.inject({ method, url: `/api/v1${url}`, payload: body as Json | undefined, headers });
    const json: Json = response.body ? (JSON.parse(response.body) as Json) : {};
    return { status: response.statusCode, json, headers: response.headers };
  };

  const signIn = async (phone: string) => {
    const requested = await call('POST', '/auth/otp/request', { phone });
    expect(requested.status).toBe(200);
    const devCode = requested.json['devCode'] as string;
    expect(devCode).toMatch(/^[0-9]{6}$/);
    const verified = await call('POST', '/auth/otp/verify', { challengeId: requested.json['challengeId'], code: devCode });
    expect(verified.status).toBe(200);
    return { token: verified.json['token'] as string, cookie: String(verified.headers['set-cookie'] ?? '') };
  };

  beforeAll(async () => {
    process.env['AUTH_SECRET'] = process.env['AUTH_SECRET'] || 'test-secret-not-for-production';
    process.env['OTP_PROVIDER'] = 'console';
    process.env['PAYMENT_PROVIDER'] = 'test';
    delete process.env['TENANT_SOURCE'];
    delete process.env['SIGNUP_MODE'];
    const { AppModule } = await import('./app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(fastifyOptions({ level: 'info', stream: logSink })));
    app.setGlobalPrefix('api/v1');
    await app.register(cookie);
    installRequestHooks(app.getHttpAdapter().getInstance());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('serves health without sign-in and refuses protected routes', async () => {
    expect((await call('GET', '/health')).status).toBe(200);
    expect((await call('GET', '/auth/me')).status).toBe(401);
    expect((await call('GET', '/organisations/current')).status).toBe(401);
    // Dev headers are ignored unless TENANT_SOURCE=dev-headers is set.
    expect((await call('GET', '/organisations/current', undefined, { 'x-org-id': '00000000-0000-4000-8000-000000000000' })).status).toBe(401);
  });

  it('rejects a wrong code and limits attempts', async () => {
    const requested = await call('POST', '/auth/otp/request', { phone: phoneA });
    const devCode = requested.json['devCode'] as string;
    const wrong = devCode === '000000' ? '111111' : '000000';
    expect((await call('POST', '/auth/otp/verify', { challengeId: requested.json['challengeId'], code: wrong })).status).toBe(401);
    expect((await call('POST', '/auth/otp/verify', { challengeId: requested.json['challengeId'], code: devCode })).status).toBe(200);
    // A consumed challenge cannot be reused.
    expect((await call('POST', '/auth/otp/verify', { challengeId: requested.json['challengeId'], code: devCode })).status).toBe(401);
  });

  it('signs up an organisation, selects it by default, and hides it from non-members', async () => {
    const a = await signIn(phoneA);
    expect(a.cookie).toContain('wso_session=');
    const auth = { authorization: `Bearer ${a.token}` };

    const me = await call('GET', '/auth/me', undefined, auth);
    expect(me.status).toBe(200);
    expect((me.json['memberships'] as unknown[]).length).toBe(0);
    // No organisation yet: a tenant route refuses with 403, not 401.
    expect((await call('GET', '/organisations/current', undefined, auth)).status).toBe(403);

    const created = await call(
      'POST',
      '/organisations',
      { legalName: 'Sri Murugan Stores', tradeName: 'Murugan Stores', tradeNameTa: 'ஸ்ரீ முருகன் ஸ்டோர்ஸ்', gstScheme: 'regular', gstin: '33ABCDE1234F1Z5', stateCode: '33', ownerName: 'Kavitha' },
      auth,
    );
    expect(created.status).toBe(201);
    const orgA = (created.json['organisation'] as Json)['id'] as string;
    expect((created.json['owner'] as Json)['name']).toBe('Kavitha');

    // Single membership: selected without a header.
    const current = await call('GET', '/organisations/current', undefined, auth);
    expect(current.status).toBe(200);
    expect((current.json['organisation'] as Json)['id']).toBe(orgA);
    expect(((current.json['branches'] as Json[])[0]['invoicePrefix'] as string)).toBe('MUR');

    // A second person with their own organisation cannot select A.
    const b = await signIn(phoneB);
    const authB = { authorization: `Bearer ${b.token}` };
    const createdB = await call('POST', '/organisations', { legalName: 'Lakshmi Traders', tradeName: 'Lakshmi Traders', gstScheme: 'unregistered' }, authB);
    expect(createdB.status).toBe(201);
    const crossTenant = await call('GET', '/organisations/current', undefined, { ...authB, 'x-org-id': orgA });
    expect(crossTenant.status).toBe(403);

    // Explicit selection of their own organisation works; cookie sign-in works too.
    const orgB = (createdB.json['organisation'] as Json)['id'] as string;
    expect((await call('GET', '/organisations/current', undefined, { ...authB, 'x-org-id': orgB })).status).toBe(200);
    const viaCookie = await call('GET', '/auth/me', undefined, { cookie: b.cookie.split(';')[0] });
    expect(viaCookie.status).toBe(200);
    expect(viaCookie.json['selectedOrgId']).toBe(orgB);
  });

  it('registers a terminal with a one-time code, serves the device, and revokes it on deactivation', async () => {
    const a = await signIn(phoneA);
    const auth = { authorization: `Bearer ${a.token}` };
    const current = await call('GET', '/organisations/current', undefined, auth);
    const branchId = (current.json['branches'] as Json[])[0]['id'] as string;
    const orgA = (current.json['organisation'] as Json)['id'] as string;

    const created = await call('POST', '/terminals', { branchId, code: 'T1', name: 'Counter 1' }, auth);
    expect(created.status).toBe(201);
    const code = created.json['registrationCode'] as string;
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    const terminalId = (created.json['terminal'] as Json)['id'] as string;

    // Wrong code refused; right code (typed in lower case with spaces) accepted once.
    expect((await call('POST', '/terminals/register', { code: 'AAAA-AAAA', devicePublicKey: 'pk' })).status).toBe(401);
    const registered = await call('POST', '/terminals/register', { code: ` ${code.toLowerCase()} `, devicePublicKey: 'ed25519:test', appVersion: '2027.1.1-dev' });
    expect(registered.status).toBe(200);
    expect(registered.json['orgId']).toBe(orgA);
    const deviceToken = registered.json['deviceToken'] as string;
    expect((await call('POST', '/terminals/register', { code, devicePublicKey: 'pk' })).status).toBe(401);

    // The device acts inside its organisation only.
    const asDevice = await call('GET', '/organisations/current', undefined, { authorization: `Device ${deviceToken}` });
    expect(asDevice.status).toBe(200);
    expect((asDevice.json['organisation'] as Json)['id']).toBe(orgA);
    // Devices have no role: creating terminals is refused.
    expect((await call('POST', '/terminals', { branchId, code: 'T2', name: 'Counter 2' }, { authorization: `Device ${deviceToken}` })).status).toBe(403);

    const listed = await call('GET', '/terminals', undefined, auth);
    expect(listed.status).toBe(200);
    expect((listed.json as unknown as Json[]).some((t) => t['id'] === terminalId && t['status'] === 'active')).toBe(true);

    // Trial plan: one counter per branch until an add-on raises the limit.
    const overLimit = await call('POST', '/terminals', { branchId, code: 'T2', name: 'Counter 2' }, auth);
    expect(overLimit.status).toBe(409);

    const deactivated = await call('POST', `/terminals/${terminalId}/deactivate`, { reason: 'PC replaced' }, auth);
    expect(deactivated.status).toBe(200);
    expect((await call('GET', '/organisations/current', undefined, { authorization: `Device ${deviceToken}` })).status).toBe(401);

    // A deactivated terminal no longer counts towards the limit.
    expect((await call('POST', '/terminals', { branchId, code: 'T2', name: 'Counter 2' }, auth)).status).toBe(201);

    // Every change left an audit row inside the organisation.
    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      const rows = await withTenant(handle.db, { orgId: orgA }, (tx) =>
        tx.select({ entity: auditLog.entity, action: auditLog.action }).from(auditLog).where(eq(auditLog.orgId, orgA)),
      );
      const keys = rows.map((r) => `${r.entity}:${r.action}`);
      for (const expected of ['organisation:create', 'terminal:create', 'terminal:register', 'terminal:deactivate']) {
        expect(keys).toContain(expected);
      }
    } finally {
      await handle.close();
    }
  });

  it('logs out and the session stops working', async () => {
    const a = await signIn(phoneA);
    const auth = { authorization: `Bearer ${a.token}` };
    expect((await call('POST', '/auth/logout', undefined, auth)).status).toBe(204);
    expect((await call('GET', '/auth/me', undefined, auth)).status).toBe(401);
  });

  it('answers with the request id, logs JSON lines with tenant context, and never logs credentials', async () => {
    // A well-formed caller id is kept; an unsafe one is replaced; the header always comes back.
    const kept = await call('GET', '/health', undefined, { 'x-request-id': 'pos-7f3a9c2e-000042' });
    expect(kept.headers['x-request-id']).toBe('pos-7f3a9c2e-000042');
    const replaced = await call('GET', '/health', undefined, { 'x-request-id': 'bad id' });
    expect(String(replaced.headers['x-request-id'])).toMatch(/^[0-9a-f-]{36}$/);

    // Error answers are JSON with the request id.
    const missing = await call('GET', '/no-such-route', undefined, { 'x-request-id': 'pos-7f3a9c2e-000043' });
    expect(missing.status).toBe(404);
    expect(missing.json['requestId']).toBe('pos-7f3a9c2e-000043');
    expect(missing.headers['x-request-id']).toBe('pos-7f3a9c2e-000043');

    // An authenticated call is logged with the request id and the tenant; the token itself never appears.
    const a = await signIn(phoneA);
    const auth = { authorization: `Bearer ${a.token}`, 'x-request-id': 'pos-7f3a9c2e-000044' };
    const current = await call('GET', '/organisations/current', undefined, auth);
    expect(current.status).toBe(200);
    const orgA = (current.json['organisation'] as Json)['id'];
    const completed = logLines.map((l) => JSON.parse(l) as Json).find((l) => l['requestId'] === 'pos-7f3a9c2e-000044' && l['msg'] === 'request completed');
    expect(completed).toBeDefined();
    expect(completed?.['orgId']).toBe(orgA);
    expect(completed?.['userId']).toBeTruthy();
    expect(completed?.['principal']).toBe('user');
    expect(completed?.['service']).toBe('api');
    expect(logLines.some((l) => l.includes(a.token))).toBe(false);
    expect(logLines.some((l) => l.includes('wso_session=') && !l.includes('[redacted]'))).toBe(false);
    for (const line of logLines) expect(() => JSON.parse(line)).not.toThrow();
  });

  it('manages people and roles, and the cashier PIN unlocks a counter device with a lockout', async () => {
    // Owner B's organisation (Lakshmi Traders): phone B still has OTP budget (five requests per hour per number).
    const b = await signIn(phoneB);
    const auth = { authorization: `Bearer ${b.token}` };
    const current = await call('GET', '/organisations/current', undefined, auth);
    const orgId = (current.json['organisation'] as Json)['id'] as string;
    const branchId = (current.json['branches'] as Json[])[0]['id'] as string;
    const phoneManager = `6${suffix}1`;
    const phoneCashier = `6${suffix}2`;
    const phoneOwner2 = `6${suffix}3`;

    // The owner gives access: a manager, a cashier scoped to the main branch, a second owner.
    const manager = await call('POST', '/users', { name: 'Mani', phone: phoneManager, role: 'manager' }, auth);
    expect(manager.status).toBe(201);
    expect(manager.json['role']).toBe('manager');
    const cashier = await call('POST', '/users', { name: 'Selvi', phone: phoneCashier, role: 'cashier', branchScope: [branchId] }, auth);
    expect(cashier.status).toBe(201);
    expect(cashier.json['pinSet']).toBe(false);
    const cashierId = cashier.json['membershipId'] as string;
    expect((await call('POST', '/users', { name: 'Selvi', phone: phoneCashier, role: 'cashier' }, auth)).json['code']).toBe('ALREADY_MEMBER');
    expect((await call('POST', '/users', { name: 'X', phone: '12345', role: 'boss' }, auth)).status).toBe(400);
    const owner2 = await call('POST', '/users', { name: 'Raja', phone: phoneOwner2, role: 'owner' }, auth);
    expect(owner2.status).toBe(201);

    // The cashier may not look at people; the manager may look and add counter roles, but not managers or owners.
    const c = await signIn(phoneCashier);
    expect((await call('GET', '/users', undefined, { authorization: `Bearer ${c.token}`, 'x-org-id': orgId })).status).toBe(403);
    const m = await signIn(phoneManager);
    const authM = { authorization: `Bearer ${m.token}`, 'x-org-id': orgId };
    expect((await call('GET', '/users', undefined, authM)).status).toBe(200);
    expect((await call('POST', '/users', { name: 'Kumar', phone: `6${suffix}4`, role: 'staff' }, authM)).status).toBe(201);
    expect((await call('POST', '/users', { name: 'Another', phone: `6${suffix}5`, role: 'manager' }, authM)).json['code']).toBe('ROLE_NOT_ALLOWED');
    const ownerRow = ((await call('GET', '/users', undefined, authM)).json as unknown as Json[]).find((r) => r['phone'] === phoneB) as Json;
    expect((await call('PATCH', `/users/${ownerRow['membershipId']}`, { role: 'staff' }, authM)).json['code']).toBe('ROLE_NOT_ALLOWED');

    // Nobody changes their own access; a second owner can suspend and restore the first.
    expect((await call('PATCH', `/users/${ownerRow['membershipId']}`, { status: 'suspended' }, auth)).json['code']).toBe('SELF_CHANGE');
    const o2 = await signIn(phoneOwner2);
    const authO2 = { authorization: `Bearer ${o2.token}`, 'x-org-id': orgId };
    expect((await call('PATCH', `/users/${ownerRow['membershipId']}`, { status: 'suspended' }, authO2)).status).toBe(200);
    expect((await call('GET', '/users', undefined, auth)).status).toBe(403); // suspended owner has no access
    expect((await call('PATCH', `/users/${ownerRow['membershipId']}`, { status: 'active' }, authO2)).status).toBe(200);
    expect((await call('PATCH', `/users/${owner2.json['membershipId']}`, { role: 'manager' }, auth)).status).toBe(200); // demote owner 2

    // PINs: a generated one is returned once, a weak one is refused, a chosen one is accepted.
    const generated = await call('POST', `/users/${cashierId}/pin`, {}, auth);
    expect(generated.status).toBe(200);
    expect(generated.json['generated']).toBe(true);
    expect(generated.json['pin']).toMatch(/^[0-9]{6}$/);
    expect((await call('POST', `/users/${cashierId}/pin`, { pin: '1234' }, auth)).json['code']).toBe('PIN_WEAK');
    expect((await call('POST', `/users/${cashierId}/pin`, { pin: '2580' }, auth)).json['generated']).toBe(false);

    // A registered counter verifies the PIN; people and anonymous callers cannot.
    const created = await call('POST', '/terminals', { branchId, code: 'T1', name: 'Counter 1' }, auth);
    expect(created.status).toBe(201);
    const registered = await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'pk' });
    const device = { authorization: `Device ${registered.json['deviceToken']}` };
    expect((await call('POST', '/auth/pin/verify', { membershipId: cashierId, pin: '2580' })).status).toBe(401);
    expect((await call('POST', '/auth/pin/verify', { membershipId: cashierId, pin: '2580' }, auth)).status).toBe(403);
    const unlocked = await call('POST', '/auth/pin/verify', { membershipId: cashierId, pin: '2580' }, device);
    expect(unlocked.status).toBe(200);
    expect(unlocked.json['role']).toBe('cashier');
    expect(unlocked.json['name']).toBe('Selvi');

    // Five wrong attempts lock the PIN; the right PIN is refused while locked; a suspended person is refused first.
    for (let i = 1; i <= 4; i++) {
      const wrong = await call('POST', '/auth/pin/verify', { membershipId: cashierId, pin: '9999' }, device);
      expect(wrong.status).toBe(401);
      expect(wrong.json['attemptsLeft']).toBe(5 - i);
    }
    expect((await call('POST', '/auth/pin/verify', { membershipId: cashierId, pin: '9999' }, device)).status).toBe(423);
    expect((await call('POST', '/auth/pin/verify', { membershipId: cashierId, pin: '2580' }, device)).json['code']).toBe('PIN_LOCKED');
    expect((await call('PATCH', `/users/${cashierId}`, { status: 'suspended' }, auth)).status).toBe(200);
    expect((await call('POST', '/auth/pin/verify', { membershipId: cashierId, pin: '2580' }, device)).json['code']).toBe('MEMBER_SUSPENDED');
    expect((await call('POST', `/users/${cashierId}/pin`, {}, auth)).json['code']).toBe('MEMBER_SUSPENDED');
  });

  it('keeps a bilingual catalogue: tax schedule by date, products found in Tamil or by barcode, audited prices, safe import', async () => {
    const b = await signIn(phoneB);
    const auth = { authorization: `Bearer ${b.token}` };
    const orgB = ((await call('GET', '/organisations/current', undefined, auth)).json['organisation'] as Json)['id'] as string;

    // Reference data: platform units and the effective-dated GST schedule (RC-032).
    const units = (await call('GET', '/catalogue/units', undefined, auth)).json as unknown as Json[];
    expect(units.find((u) => u['code'] === 'KG')).toMatchObject({ decimals: 3, nameTa: 'கிலோ' });
    const classes = (await call('GET', '/catalogue/tax-classes', undefined, auth)).json as unknown as Json[];
    const byCode = (code: string) => classes.find((c) => c['code'] === code) as Json;
    expect(byCode('GST5')['ratePercent']).toBe(5);
    expect(byCode('GST40')['ratePercent']).toBe(40);
    expect(byCode('GST12')['ratePercent']).toBeNull(); // closed on 2025-09-21
    expect((byCode('GST12')['rates'] as Json[])[0]['effectiveTo']).toBe('2025-09-21');

    // A loose item in both languages, with HSN and an EAN-13.
    const rice = await call('POST', '/catalogue/products', { name: 'Ponni Rice', name_ta: 'பொன்னி அரிசி', unit: 'kg', tax_class: '5%', hsn: '1006', selling_price: 62.5, mrp: 65, barcode: '8901030895470', is_loose: true }, auth);
    expect(rice.status).toBe(201);
    expect(rice.json['unit']).toMatchObject({ code: 'KG' });
    expect(rice.json['taxClass']).toMatchObject({ code: 'GST5', ratePercent: 5 });
    expect((rice.json['variant'] as Json)['sku']).toMatch(/^I[A-Z2-9]{7}$/);
    expect(rice.json['barcodes']).toEqual(['8901030895470']);
    const riceId = rice.json['id'] as string;

    // Validation and barcode uniqueness.
    const bad = await call('POST', '/catalogue/products', { name: 'Bad', tax_class: 'GST5', selling_price: 'ten' }, auth);
    expect(bad.status).toBe(400);
    expect((bad.json['errors'] as Json[]).map((e) => e['field'])).toEqual(['selling_price']);
    expect((await call('POST', '/catalogue/products', { name: 'Dup', tax_class: 'GST5', selling_price: 1, barcode: '8901030895470' }, auth)).json['code']).toBe('BARCODE_IN_USE');

    // Found by a Tamil prefix, by barcode, and not by nonsense.
    expect(((await call('GET', '/catalogue/products?q=பொன்', undefined, auth)).json as unknown as Json[]).map((p) => p['id'])).toEqual([riceId]);
    expect(((await call('GET', '/catalogue/products?q=8901030895470', undefined, auth)).json as unknown as Json[]).length).toBe(1);
    expect(((await call('GET', '/catalogue/products?q=zzzz', undefined, auth)).json as unknown as Json[]).length).toBe(0);

    // A price change is audited as a price event.
    const repriced = await call('PATCH', `/catalogue/products/${riceId}`, { selling_price: 60 }, auth);
    expect(repriced.status).toBe(200);
    expect((repriced.json['variant'] as Json)['sellingPrice']).toBe(60);
    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      const rows = await withTenant(handle.db, { orgId: orgB }, (tx) => tx.select({ entity: auditLog.entity, action: auditLog.action }).from(auditLog).where(eq(auditLog.orgId, orgB)));
      const keys = rows.map((r) => `${r.entity}:${r.action}`);
      expect(keys).toContain('product:create');
      expect(keys).toContain('variant:price');
    } finally {
      await handle.close();
    }

    // Import: one bad row means nothing is written; a clean commit creates; a re-import updates, not duplicates.
    const rows = [
      { sku: 'T1', name: 'Toor Dal', name_ta: 'துவரம் பருப்பு', unit: 'KG', tax_class: 'GST5', selling_price: '140', mrp: '150', is_loose: 'yes' },
      { sku: 'T2', name: 'Sunflower Oil 1L', name_ta: 'சூரியகாந்தி எண்ணெய் 1 லி', unit: 'PCS', tax_class: '5', selling_price: '165', barcode: '8901030895487', category: 'Oils' },
      { sku: 'T3', name: 'Mystery', unit: 'PCS', tax_class: 'GST99', selling_price: '10' },
    ];
    const invalid = await call('POST', '/catalogue/products/import', { mode: 'commit', rows }, auth);
    expect(invalid.status).toBe(200);
    expect(invalid.json).toMatchObject({ total: 3, valid: 2, created: 0, updated: 0 });
    expect((invalid.json['errors'] as Json[])[0]).toMatchObject({ row: 3, field: 'tax_class' });
    expect(((await call('GET', '/catalogue/products?q=Toor', undefined, auth)).json as unknown as Json[]).length).toBe(0);

    const committed = await call('POST', '/catalogue/products/import', { mode: 'commit', rows: rows.slice(0, 2) }, auth);
    expect(committed.json).toMatchObject({ created: 2, updated: 0, errors: [] });
    const again = await call('POST', '/catalogue/products/import', { mode: 'commit', rows: [{ ...rows[0], selling_price: '145' }, { sku: 'T4', name: 'Sugar', unit: 'KG', tax_class: 'GST5', selling_price: '44' }] }, auth);
    expect(again.json).toMatchObject({ created: 1, updated: 1 });
    const dal = ((await call('GET', '/catalogue/products?q=T1', undefined, auth)).json as unknown as Json[]).filter((p) => (p['variant'] as Json)['sku'] === 'T1');
    expect(dal.length).toBe(1);
    expect((dal[0]['variant'] as Json)['sellingPrice']).toBe(145);
    expect(dal[0]['categoryName']).toBeNull();
    const oil = ((await call('GET', '/catalogue/products?q=8901030895487', undefined, auth)).json as unknown as Json[])[0];
    expect(oil['categoryName']).toBe('Oils');

    // Another organisation sees none of it.
    const d = await signIn(`6${suffix}9`);
    const authD = { authorization: `Bearer ${d.token}` };
    await call('POST', '/organisations', { legalName: 'Devi Stores', tradeName: 'Devi Stores', gstScheme: 'unregistered' }, authD);
    expect(((await call('GET', '/catalogue/products?q=பொன்', undefined, authD)).json as unknown as Json[]).length).toBe(0);
    expect((await call('GET', `/catalogue/products/${riceId}`, undefined, authD)).status).toBe(404);
    // Staff read the catalogue but cannot change it (the cashier of the people test is suspended by then).
    const staff = await signIn(`6${suffix}4`);
    const authC = { authorization: `Bearer ${staff.token}`, 'x-org-id': orgB };
    expect((await call('GET', '/catalogue/products?q=T1', undefined, authC)).status).toBe(200);
    expect((await call('POST', '/catalogue/products', { name: 'Nope', tax_class: 'GST5', selling_price: 1 }, authC)).status).toBe(403);
  });

  it('keeps a stock ledger: manual entries, counts, unit decimals, the negative-stock setting, low stock and history', async () => {
    const b = await signIn(phoneB);
    const auth = { authorization: `Bearer ${b.token}` };
    const current = await call('GET', '/organisations/current', undefined, auth);
    const orgB = (current.json['organisation'] as Json)['id'] as string;
    const branchId = (current.json['branches'] as Json[])[0]['id'] as string;
    const rice = ((await call('GET', '/catalogue/products?q=8901030895470', undefined, auth)).json as unknown as Json[])[0];
    const riceVariant = (rice['variant'] as Json)['id'] as string;
    const oil = ((await call('GET', '/catalogue/products?q=8901030895487', undefined, auth)).json as unknown as Json[])[0];
    const oilVariant = (oil['variant'] as Json)['id'] as string;
    const adjust = (body: Json, headers = auth) => call('POST', '/inventory/adjustments', { branchId, ...body }, headers);
    const level = async (variantId: string) => ((await call('GET', `/inventory/levels?branchId=${branchId}`, undefined, auth)).json as unknown as Json[]).find((r) => r['variantId'] === variantId) as Json;

    expect((await level(riceVariant))['onHandText']).toBe('0');
    expect((await adjust({ variantId: riceVariant, reason: 'opening', quantity: 25 })).json).toMatchObject({ delta: 25, onHand: 25, negative: false });
    expect((await adjust({ variantId: riceVariant, reason: 'wastage', quantity: 1.5, note: 'spilled' })).json).toMatchObject({ delta: -1.5, onHand: 23.5, onHandText: '23.5' });
    expect((await adjust({ variantId: riceVariant, reason: 'count', quantity: 23 })).json).toMatchObject({ delta: -0.5, onHand: 23 });
    expect((await adjust({ variantId: oilVariant, reason: 'opening', quantity: 1.5 })).json['code']).toBe('ADJUSTMENT_DECIMALS'); // pieces
    expect((await adjust({ variantId: riceVariant, reason: 'count', quantity: 23 })).json['code']).toBe('ADJUSTMENT_ZERO');
    expect((await adjust({ variantId: riceVariant, reason: 'opening', quantity: 'lots' })).status).toBe(400);

    // Default mode warns: stock may go below zero and the item becomes an exception.
    expect((await call('GET', '/settings', undefined, auth)).json['inventory.negative_stock']).toBe('warn');
    expect((await adjust({ variantId: riceVariant, reason: 'wastage', quantity: 30 })).json).toMatchObject({ onHand: -7, negative: true, warned: true });
    expect(((await call('GET', `/inventory/exceptions?branchId=${branchId}`, undefined, auth)).json as unknown as Json[]).map((r) => r['variantId'])).toEqual([riceVariant]);

    // Owners set the mode; managers cannot; invalid values are refused; block then refuses the movement.
    const m = await signIn(`6${suffix}1`);
    expect((await call('PUT', '/settings/inventory.negative_stock', { value: 'block' }, { authorization: `Bearer ${m.token}`, 'x-org-id': orgB })).status).toBe(403);
    expect((await call('PUT', '/settings/inventory.negative_stock', { value: 'sometimes' }, auth)).json['code']).toBe('INVALID_SETTING');
    expect((await call('PUT', '/settings/inventory.negative_stock', { value: 'block' }, auth)).json).toEqual({ key: 'inventory.negative_stock', value: 'block' });
    expect((await adjust({ variantId: riceVariant, reason: 'wastage', quantity: 1 })).json['code']).toBe('NEGATIVE_STOCK');
    expect((await adjust({ variantId: riceVariant, reason: 'count', quantity: 10 })).json).toMatchObject({ delta: 17, onHand: 10, negative: false });

    // Low stock follows the reorder level.
    const oilUpdate = await call('PATCH', `/catalogue/products/${oil['id']}`, { reorder_level: 12 }, auth);
    expect(oilUpdate.status).toBe(200);
    expect(((await call('GET', `/inventory/low-stock?branchId=${branchId}`, undefined, auth)).json as unknown as Json[]).some((r) => r['variantId'] === oilVariant)).toBe(true);
    expect((await adjust({ variantId: oilVariant, reason: 'opening', quantity: 20 })).status).toBe(201);
    expect(((await call('GET', `/inventory/low-stock?branchId=${branchId}`, undefined, auth)).json as unknown as Json[]).some((r) => r['variantId'] === oilVariant)).toBe(false);

    // The ledger, newest first, with signed quantities and the note.
    const history = (await call('GET', `/inventory/movements?variantId=${riceVariant}&branchId=${branchId}`, undefined, auth)).json as unknown as Json[];
    expect(history.map((h) => h['reason'])).toEqual(['count', 'wastage', 'count', 'wastage', 'opening']);
    expect(history.map((h) => h['qtyText'])).toEqual(['+17', '−30', '−0.5', '−1.5', '+25']);
    expect(history[3]['note']).toBe('spilled');

    // Audited; the application cannot edit the ledger; staff read but cannot write; other organisations see nothing.
    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      const keys = (await withTenant(handle.db, { orgId: orgB }, (tx) => tx.select({ entity: auditLog.entity, action: auditLog.action }).from(auditLog).where(eq(auditLog.orgId, orgB)))).map((r) => `${r.entity}:${r.action}`);
      expect(keys).toContain('stock:adjust');
      expect(keys).toContain('setting:update');
      await expect(withTenant(handle.db, { orgId: orgB }, (tx) => tx.execute(sql`DELETE FROM inventory.stock_movement WHERE variant_id = ${riceVariant}`))).rejects.toThrow();
    } finally {
      await handle.close();
    }
    const staff = await signIn(`6${suffix}4`);
    const authS = { authorization: `Bearer ${staff.token}`, 'x-org-id': orgB };
    expect((await call('GET', `/inventory/levels?branchId=${branchId}`, undefined, authS)).status).toBe(200);
    expect((await adjust({ variantId: riceVariant, reason: 'opening', quantity: 1 }, authS)).status).toBe(403);
    const d = await signIn(`6${suffix}9`);
    expect(((await call('GET', '/inventory/levels?q=Ponni', undefined, { authorization: `Bearer ${d.token}` })).json as unknown as Json[]).length).toBe(0);
  });

  /** Move the active subscription's dates instead of waiting days: hours from now for the period end and for the end of access. */
  const shiftActiveSubscription = async (orgId: string, endInHours: number, accessInHours: number) => {
    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      await withTenant(handle.db, { orgId }, async (tx) => {
        await tx.execute(sql`UPDATE core.subscription SET period_start = now() - interval '40 days', period_end = now() + ${endInHours} * interval '1 hour', access_until = now() + ${accessInHours} * interval '1 hour' WHERE org_id = ${orgId} AND status = 'active'`);
        await tx.execute(sql`UPDATE core.entitlement SET effective_to = now() + ${accessInHours} * interval '1 hour' WHERE subscription_id = (SELECT id FROM core.subscription WHERE org_id = ${orgId} AND status = 'active')`);
      });
    } finally {
      await handle.close();
    }
  };
  const phoneE = `9${suffix}5`;

  it('starts every organisation as a 5-day demo, one per person, and turns it read-only when the demo ends', async () => {
    // The entry site reads the offer without signing in.
    const offer = await call('GET', '/plans');
    expect(offer.status).toBe(200);
    expect(offer.json['signupOpen']).toBe(true);
    expect(offer.json['demo']).toMatchObject({ code: 'DEMO', name: 'Five-day demo', days: 5 });

    const e = await signIn(phoneE);
    const auth = { authorization: `Bearer ${e.token}` };
    const created = await call('POST', '/organisations', { legalName: 'Demo Stores', tradeName: 'Demo Stores', gstScheme: 'unregistered' }, auth);
    expect(created.status).toBe(201);
    expect(created.json['subscription']).toMatchObject({ kind: 'demo', planCode: 'DEMO', daysLeft: 5 });
    const orgE = (created.json['organisation'] as Json)['id'] as string;
    const branchId = (created.json['branch'] as Json)['id'] as string;

    const account = await call('GET', '/subscription', undefined, auth);
    expect(account.status).toBe(200);
    expect(account.json['access']).toEqual({ state: 'full', reason: 'ACTIVE', canWrite: true, daysLeft: 5 });
    expect(account.json['subscription']).toMatchObject({ kind: 'demo', planCode: 'DEMO', planName: 'Five-day demo', status: 'active' });

    // One demo per person: a second organisation is refused and nothing is left behind.
    const second = await call('POST', '/organisations', { legalName: 'Second Stores', tradeName: 'Second Stores', gstScheme: 'unregistered' }, auth);
    expect(second.status).toBe(409);
    expect(second.json['code']).toBe('DEMO_ALREADY_USED');
    expect(((await call('GET', '/auth/me', undefined, auth)).json['memberships'] as unknown[]).length).toBe(1);

    // While the demo runs, changes work.
    const product = await call('POST', '/catalogue/products', { name: 'Salt', tax_class: 'GST5', selling_price: 20 }, auth);
    expect(product.status).toBe(201);
    const variantId = (product.json['variant'] as Json)['id'] as string;

    // A counter and a cashier exist before the demo ends.
    const counter = await call('POST', '/terminals', { branchId, code: 'T0', name: 'Counter 0' }, auth);
    expect(counter.status).toBe(201);
    const cashier = await call('POST', '/users', { name: 'Selvi', phone: `6${suffix}6`, role: 'cashier' }, auth);
    expect(cashier.status).toBe(201);

    // Five days later.
    await shiftActiveSubscription(orgE, -24, -24);
    const ended = await call('GET', '/subscription', undefined, auth);
    expect(ended.json['access']).toEqual({ state: 'read_only', reason: 'DEMO_ENDED', canWrite: false, daysLeft: 0 });

    // Signing in, looking and a person's own profile keep working.
    expect((await call('GET', '/catalogue/products', undefined, auth)).status).toBe(200);
    expect((await call('GET', '/auth/me', undefined, auth)).status).toBe(200);
    expect((await call('PATCH', '/auth/me', { preferredLanguage: 'en' }, auth)).status).toBe(200);
    // A fresh sign-in on another device works, sees the same read-only account, and can sign out again.
    const otherDevice = await signIn(phoneE);
    const otherAuth = { authorization: `Bearer ${otherDevice.token}` };
    expect(((await call('GET', '/subscription', undefined, otherAuth)).json['access'] as Json)['state']).toBe('read_only');
    expect((await call('POST', '/auth/logout', {}, otherAuth)).status).toBeLessThan(300);
    expect((await call('GET', '/auth/me', undefined, otherAuth)).status).toBe(401);

    // Every change to the shop is refused, with the reason.
    const changes: Array<['POST' | 'PATCH' | 'PUT', string, Json]> = [
      ['POST', '/catalogue/products', { name: 'Sugar', tax_class: 'GST5', selling_price: 44 }],
      ['PATCH', `/catalogue/products/${product.json['id']}`, { selling_price: 21 }],
      ['POST', '/catalogue/products/import', { mode: 'commit', rows: [{ name: 'Jaggery', tax_class: 'GST5', selling_price: '60' }] }],
      ['POST', '/users', { name: 'Mani', phone: `6${suffix}7`, role: 'cashier' }],
      ['POST', '/terminals', { branchId, code: 'T1', name: 'Counter 1' }],
      ['PUT', '/settings/inventory.negative_stock', { value: 'block' }],
      ['POST', '/inventory/adjustments', { branchId, variantId, reason: 'opening', quantity: 1 }],
    ];
    for (const [method, url, body] of changes) {
      const refused = await call(method, url, body, auth);
      expect(refused.status, `${method} ${url}`).toBe(403);
      expect(refused.json['code'], `${method} ${url}`).toBe('ACCOUNT_READ_ONLY');
      expect(refused.json['reason']).toBe('DEMO_ENDED');
    }
    // Taking access away always works: a lost counter PC can be cut off and a person suspended. Giving access back is a change.
    const terminalId = (counter.json['terminal'] as Json)['id'] as string;
    const cutOff = await call('POST', `/terminals/${terminalId}/deactivate`, { reason: 'PC lost' }, auth);
    expect(cutOff.status).toBe(200);
    const suspended = await call('PATCH', `/users/${cashier.json['membershipId']}`, { status: 'suspended' }, auth);
    expect(suspended.status).toBe(200);
    expect(suspended.json['status']).toBe('suspended');
    for (const body of [{ status: 'active' }, { role: 'manager' }, { status: 'suspended', role: 'manager' }] as Json[]) {
      const refused = await call('PATCH', `/users/${cashier.json['membershipId']}`, body, auth);
      expect(refused.status, JSON.stringify(body)).toBe(403);
      expect(refused.json['code'], JSON.stringify(body)).toBe('ACCOUNT_READ_ONLY');
    }
    expect(((await call('GET', '/catalogue/products?q=Sugar', undefined, auth)).json as unknown as Json[]).length).toBe(0);
    expect((((await call('GET', `/catalogue/products/${product.json['id']}`, undefined, auth)).json['variant']) as Json)['sellingPrice']).toBe(20);
  });

  it.skipIf(!process.env['DATABASE_OWNER_URL'])('activates a paid plan once on a confirmed payment, restores a read-only account, and honours grace', async () => {
    // A test plan with a test price: the catalogue is platform data, so the owner role inserts it. No real price exists (OD-007).
    const planCode = `T${suffix}`;
    const draftCode = `D${suffix}`; // not published
    const unpricedCode = `N${suffix}`; // published, but no price approved
    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    try {
      await owner.query(`INSERT INTO core.plan (code, kind, name, name_ta, status, grace_days, sort) VALUES ($1, 'paid', 'Test Retail', 'சோதனை ரீடெய்ல்', 'published', 3, 900)`, [planCode]);
      await owner.query(`INSERT INTO core.plan_entitlement (plan_code, module, feature, limit_value) VALUES ($1, 'ADMIN', 'branches', 5), ($1, 'POS', 'terminals_per_branch', 2), ($1, 'ADMIN', 'users', 25)`, [planCode]);
      await owner.query(`INSERT INTO core.plan_price (plan_code, period, amount, effective_from, source) VALUES ($1, 'monthly', 100.00, current_date, 'test fixture, not a real price')`, [planCode]);
      // Prices that are not in force: one that starts next month, one that ended yesterday.
      await owner.query(
        `INSERT INTO core.plan_price (plan_code, period, amount, effective_from, effective_to, source) VALUES ($1, 'annual', 1000.00, current_date + 30, NULL, 'test fixture, not a real price'), ($1, 'annual', 900.00, current_date - 60, current_date - 1, 'test fixture, not a real price')`,
        [planCode],
      );
      await owner.query(`INSERT INTO core.plan (code, kind, name, status, sort) VALUES ($1, 'paid', 'Test Draft', 'draft', 901), ($2, 'paid', 'Test Unpriced', 'published', 902)`, [draftCode, unpricedCode]);
      await owner.query(`INSERT INTO core.plan_price (plan_code, period, amount, effective_from, source) VALUES ($1, 'monthly', 50.00, current_date, 'test fixture, not a real price')`, [draftCode]);

      const e = await signIn(phoneE);
      const auth = { authorization: `Bearer ${e.token}` };
      const current = await call('GET', '/organisations/current', undefined, auth);
      const orgE = (current.json['organisation'] as Json)['id'] as string;
      const branchId = (current.json['branches'] as Json[])[0]['id'] as string;
      expect(((await call('GET', '/subscription', undefined, auth)).json['access'] as Json)['state']).toBe('read_only');

      // The public offer shows the plan with its price in force, and that it can be bought.
      const offer = await call('GET', '/plans');
      expect(offer.json['paymentsAvailable']).toBe(true);
      const offered = offer.json['plans'] as Json[];
      expect(offered.find((p) => p['code'] === planCode)).toEqual({ code: planCode, name: 'Test Retail', nameTa: 'சோதனை ரீடெய்ல்', purchasable: true, prices: [{ period: 'monthly', amount: 100, currency: 'INR' }] });
      // A plan that is not published is not shown; a published plan without a price in force is shown without a price and cannot be bought.
      expect(offered.find((p) => p['code'] === draftCode)).toBeUndefined();
      expect(offered.find((p) => p['code'] === unpricedCode)).toMatchObject({ prices: [], purchasable: false });

      // What cannot be bought.
      expect((await call('POST', '/subscription/checkout', { planCode: 'NOPE', period: 'monthly' }, auth)).json['code']).toBe('PLAN_NOT_AVAILABLE');
      expect((await call('POST', '/subscription/checkout', { planCode: 'DEMO', period: 'monthly' }, auth)).json['code']).toBe('PLAN_NOT_AVAILABLE');
      expect((await call('POST', '/subscription/checkout', { planCode, period: 'annual' }, auth)).json['code']).toBe('PRICE_NOT_AVAILABLE');
      expect((await call('POST', '/subscription/checkout', { planCode: draftCode, period: 'monthly' }, auth)).json['code']).toBe('PLAN_NOT_AVAILABLE');
      expect((await call('POST', '/subscription/checkout', { planCode: unpricedCode, period: 'monthly' }, auth)).json['code']).toBe('PRICE_NOT_AVAILABLE');
      expect((await call('POST', '/subscription/checkout', { planCode, period: 'weekly' }, auth)).status).toBe(400);
      expect((await call('POST', '/subscription/checkout', { planCode, period: 'monthly' })).status).toBe(401);

      // A failed payment changes nothing, and a failed intent cannot be revived.
      const first = await call('POST', '/subscription/checkout', { planCode, period: 'monthly' }, auth);
      expect(first.status).toBe(201);
      expect(first.json).toMatchObject({ planCode, period: 'monthly', amount: 100, currency: 'INR', provider: 'test', test: true });
      const confirmFirst = `/subscription/checkout/${first.json['intentId']}/test-confirm`;
      const failed = await call('POST', confirmFirst, { outcome: 'failed' }, auth);
      expect(failed.json['status']).toBe('failed');
      expect((failed.json['access'] as Json)['state']).toBe('read_only');
      expect((await call('POST', confirmFirst, { outcome: 'succeeded' }, auth)).json['status']).toBe('failed');
      expect((await call('POST', confirmFirst, { outcome: 'maybe' }, auth)).status).toBe(400);

      // A confirmed payment activates the plan, once.
      const second = await call('POST', '/subscription/checkout', { planCode, period: 'monthly' }, auth);
      const confirmSecond = `/subscription/checkout/${second.json['intentId']}/test-confirm`;
      const paid = await call('POST', confirmSecond, { outcome: 'succeeded' }, auth);
      expect(paid.status).toBe(200);
      expect(paid.json['status']).toBe('succeeded');
      expect(paid.json['subscription']).toMatchObject({ kind: 'paid', planCode, period: 'monthly', status: 'active' });
      expect(paid.json['access']).toMatchObject({ state: 'full', reason: 'ACTIVE', canWrite: true });
      const daysLeft = (paid.json['access'] as Json)['daysLeft'] as number;
      expect(daysLeft).toBeGreaterThanOrEqual(28);
      expect(daysLeft).toBeLessThanOrEqual(31);
      const again = await call('POST', confirmSecond, { outcome: 'succeeded' }, auth);
      expect(again.json['status']).toBe('succeeded');
      expect((again.json['history'] as Json[]).map((h) => `${h['kind']}:${h['status']}`)).toEqual(['paid:active', 'demo:converted']);

      // Changes work again, under the paid plan's limits: two counters per branch, not one.
      expect((await call('POST', '/catalogue/products', { name: 'Sugar', tax_class: 'GST5', selling_price: 44 }, auth)).status).toBe(201);
      expect((await call('POST', '/terminals', { branchId, code: 'T1', name: 'Counter 1' }, auth)).status).toBe(201);
      expect((await call('POST', '/terminals', { branchId, code: 'T2', name: 'Counter 2' }, auth)).status).toBe(201);
      expect((await call('POST', '/terminals', { branchId, code: 'T3', name: 'Counter 3' }, auth)).json['code']).toBe('PLAN_LIMIT');

      // Only an owner buys a plan.
      expect((await call('POST', '/users', { name: 'Mani', phone: `6${suffix}8`, role: 'manager' }, auth)).status).toBe(201);
      const manager = await signIn(`6${suffix}8`);
      expect((await call('POST', '/subscription/checkout', { planCode, period: 'monthly' }, { authorization: `Bearer ${manager.token}`, 'x-org-id': orgE })).status).toBe(403);

      // The period ends: three grace days with full use, then read-only until a renewal.
      await shiftActiveSubscription(orgE, -24, 48);
      expect((await call('GET', '/subscription', undefined, auth)).json['access']).toEqual({ state: 'grace', reason: 'GRACE', canWrite: true, daysLeft: 2 });
      expect((await call('POST', '/catalogue/products', { name: 'Tea', tax_class: 'GST5', selling_price: 115 }, auth)).status).toBe(201);
      await shiftActiveSubscription(orgE, -96, -1);
      expect((await call('GET', '/subscription', undefined, auth)).json['access']).toEqual({ state: 'read_only', reason: 'SUBSCRIPTION_LAPSED', canWrite: false, daysLeft: 0 });
      const lapsed = await call('POST', '/catalogue/products', { name: 'Coffee', tax_class: 'GST5', selling_price: 90 }, auth);
      expect(lapsed.status).toBe(403);
      expect(lapsed.json['reason']).toBe('SUBSCRIPTION_LAPSED');

      const renewal = await call('POST', '/subscription/checkout', { planCode, period: 'monthly' }, auth);
      const renewed = await call('POST', `/subscription/checkout/${renewal.json['intentId']}/test-confirm`, { outcome: 'succeeded' }, auth);
      expect((renewed.json['access'] as Json)['state']).toBe('full');
      expect((renewed.json['history'] as Json[]).map((h) => `${h['kind']}:${h['status']}`)).toEqual(['paid:active', 'paid:ended', 'demo:converted']);
      expect((await call('POST', '/catalogue/products', { name: 'Coffee', tax_class: 'GST5', selling_price: 90 }, auth)).status).toBe(201);

      // Each step left an audit row.
      const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
      try {
        const keys = (await withTenant(handle.db, { orgId: orgE }, (tx) => tx.select({ entity: auditLog.entity, action: auditLog.action }).from(auditLog).where(eq(auditLog.orgId, orgE)))).map((r) => `${r.entity}:${r.action}`);
        expect(keys.filter((k) => k === 'subscription:start').length).toBe(1);
        expect(keys.filter((k) => k === 'subscription:activate').length).toBe(2);
      } finally {
        await handle.close();
      }
    } finally {
      await owner.query(`UPDATE core.plan SET status = 'retired' WHERE code = ANY($1)`, [[planCode, draftCode, unpricedCode]]);
      await owner.end();
    }
  });

  it('starts a new account in the sign-up language and keeps later changes; Tamil and English only', async () => {
    const phoneC = `7${suffix}0`.slice(0, 10).padEnd(10, '3');
    const requested = await call('POST', '/auth/otp/request', { phone: phoneC });
    const verified = await call('POST', '/auth/otp/verify', { challengeId: requested.json['challengeId'], code: requested.json['devCode'], preferredLanguage: 'en' });
    expect(verified.status).toBe(200);
    const auth = { authorization: `Bearer ${verified.json['token']}` };
    expect(((await call('GET', '/auth/me', undefined, auth)).json['user'] as Json)['preferredLanguage']).toBe('en');

    const changed = await call('PATCH', '/auth/me', { preferredLanguage: 'ta' }, auth);
    expect(changed.status).toBe(200);
    expect(changed.json['preferredLanguage']).toBe('ta');
    expect(((await call('GET', '/auth/me', undefined, auth)).json['user'] as Json)['preferredLanguage']).toBe('ta');

    expect((await call('PATCH', '/auth/me', { preferredLanguage: 'fr' }, auth)).status).toBe(400);
    expect((await call('PATCH', '/auth/me', {}, auth)).status).toBe(400);
    expect((await call('PATCH', '/auth/me', { preferredLanguage: 'en' })).status).toBe(401);

    // Signing in again with another language does not override the stored preference.
    const again = await call('POST', '/auth/otp/request', { phone: phoneC });
    const verifiedAgain = await call('POST', '/auth/otp/verify', { challengeId: again.json['challengeId'], code: again.json['devCode'], preferredLanguage: 'en' });
    expect(verifiedAgain.status).toBe(200);
    expect((verifiedAgain.json['user'] as Json)['preferredLanguage']).toBe('ta');
  });
});
