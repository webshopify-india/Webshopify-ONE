/**
 * API end-to-end suite against a migrated PostgreSQL (DATABASE_URL set):
 * sign-in by OTP, organisation signup, organisation selection, terminal
 * registration and device access, and cross-tenant refusal through the real
 * HTTP layer (Fastify inject). Skipped when no database is configured.
 */
import { crc32, deflateSync, inflateRawSync } from 'node:zlib';
import cookie from '@fastify/cookie';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { auditLog, createDb, withTenant, withoutTenant } from '@webshopify-one/core';
import type { CounterBill, CounterReturn } from '@webshopify-one/contracts';
import { addDays, todayInIndia } from '@webshopify-one/inventory';
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { billNumber, billTotals, financialYear, type BillLineInput, type BillType } from '@webshopify-one/pos/bill';
import { CounterStore, sheetOf, ulid, type KeptBill, type KeptCredit } from '@webshopify-one/pos';
import { publicKeyFrom, readLine, seal, spkiOf } from '@webshopify-one/pos/rescue';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXPORTED, NOT_EXPORTED } from './exports/export-tables';
import { fastifyOptions, installRequestHooks } from './observability/fastify-setup';

const hasDb = Boolean(process.env['DATABASE_URL']);

/** The files of a zip, by its own list at the end. */
function unzipped(file: Buffer): Record<string, string> {
  const out: Record<string, string> = {}, end = file.length - 22;
  let at = file.readUInt32LE(end + 16);
  for (let n = file.readUInt16LE(end + 10); n > 0; n--) {
    const size = file.readUInt32LE(at + 20), name = file.readUInt16LE(at + 28), local = file.readUInt32LE(at + 42), from = local + 30 + file.readUInt16LE(local + 26);
    out[file.toString('utf8', at + 46, at + 46 + name)] = inflateRawSync(file.subarray(from, from + size)).toString('utf8');
    at += 46 + name;
  }
  return out;
}

/** A picture of one colour, as a PNG. */
function png(width: number, height: number, [r, g, b]: [number, number, number]): Buffer {
  const part = (type: string, body: Buffer) => {
    const named = Buffer.concat([Buffer.from(type), body]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(body.length);
    sum.writeUInt32BE(crc32(named));
    return Buffer.concat([size, named, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([r, g, b]))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part('IHDR', head), part('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), part('IEND', Buffer.alloc(0))]);
}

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
  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown, headers: Record<string, string> = {}) => {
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
    process.env['SITES_ZONE'] = 'sites.test';
    process.env['PICTURES_BIN'] = resolve(__dirname, '../../../../dist/apps/pictures/pictures');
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

  it('counts every wrong sign-in code and stops at five, also when they arrive together; a code works once and not after its time; a number gets five codes an hour (SB-07)', async () => {
    const phone = `8${suffix}8`;
    const ask = () => call('POST', '/auth/otp/request', { phone });
    const verify = (challengeId: unknown, code: string) => call('POST', '/auth/otp/verify', { challengeId, code });
    const other = (code: string) => (code === '000000' ? '111111' : '000000');

    // Five wrong codes, one after another: after that the right code is refused too.
    const first = await ask();
    const firstCode = first.json['devCode'] as string;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const wrong = await verify(first.json['challengeId'], other(firstCode));
      expect([attempt, wrong.status, wrong.json['message']]).toEqual([attempt, 401, 'Incorrect code']);
    }
    const tooLate = await verify(first.json['challengeId'], firstCode);
    expect([tooLate.status, tooLate.json['message']]).toEqual([401, 'Too many attempts; request a new code']);

    // Forty guesses at the same moment are counted one by one: five are weighed, the rest are turned away.
    const second = await ask();
    const secondCode = second.json['devCode'] as string;
    const burst = await Promise.all(Array.from({ length: 40 }, () => verify(second.json['challengeId'], other(secondCode))));
    expect(burst.map((r) => r.status).filter((status) => status !== 401)).toEqual([]);
    expect(burst.filter((r) => r.json['message'] === 'Incorrect code')).toHaveLength(5);
    expect((await verify(second.json['challengeId'], secondCode)).status).toBe(401);

    // A code does not work after its time.
    const third = await ask();
    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      await withoutTenant(handle.db, (tx) => tx.execute(sql`UPDATE core.otp_challenge SET expires_at = now() - interval '1 second' WHERE id = ${third.json['challengeId']}`));
    } finally {
      await handle.close();
    }
    const expired = await verify(third.json['challengeId'], third.json['devCode'] as string);
    expect([expired.status, expired.json['message']]).toEqual([401, 'Code expired or already used; request a new one']);

    // The right code sent twice at the same moment signs in once.
    const fourth = await ask();
    const twice = await Promise.all([1, 2].map(() => verify(fourth.json['challengeId'], fourth.json['devCode'] as string)));
    expect(twice.map((r) => r.status).sort()).toEqual([200, 401]);

    // Five codes an hour for one number; the sixth request is refused.
    expect((await ask()).status).toBe(200);
    const sixth = await ask();
    expect(sixth.status).toBe(429);
    // Ten requests at the same moment for another number: five codes, not ten.
    const together = await Promise.all(Array.from({ length: 10 }, () => call('POST', '/auth/otp/request', { phone: `8${suffix}9` })));
    expect(together.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 429, 429, 429, 429, 429]);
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

  /** Moves the dates of a counter's secret instead of waiting a year. */
  const withDevice = async (terminalId: string, set: string) => {
    const ask = async (text: string) => {
      const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
      await owner.connect();
      try {
        return (await owner.query(text, [terminalId])).rows as Array<{ days: number }>;
      } finally {
        await owner.end();
      }
    };
    await ask(`UPDATE core.device_session SET ${set} WHERE terminal_id = $1`);
    return { daysLeft: async () => (await ask('SELECT extract(epoch FROM expires_at - now())::float8 / 86400 AS days FROM core.device_session WHERE terminal_id = $1'))[0].days };
  };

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

    // Its secret lasts a year from its last use, and not at all once it has run out (ISS-079).
    const session = await withDevice(terminalId, `expires_at = now() + interval '1 day', last_seen_at = now() - interval '1 hour'`);
    expect((await call('POST', '/counter/hello', {}, { authorization: `Device ${deviceToken}` })).status).toBe(200);
    expect(await session.daysLeft()).toBeGreaterThan(364);
    await withDevice(terminalId, `expires_at = now() - interval '1 second', last_seen_at = now() - interval '1 hour'`);
    const ranOut = await call('POST', '/counter/hello', {}, { authorization: `Device ${deviceToken}` });
    expect([ranOut.status, ranOut.json['code']]).toEqual([401, undefined]);
    await withDevice(terminalId, `expires_at = now() + interval '1 year'`);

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

    // No price above the MRP (Packaged Commodities Rules, 18(2); WSO-048): typed, changed, or imported. The dal's MRP is 150.
    const above = (json: Json) => (json['errors'] as Json[]).map((e) => [e['row'], e['field'], e['code']]);
    const importRows = (mode: string, list: Json[]) => call('POST', '/catalogue/products/import', { mode, rows: list }, auth);
    const dalPrice = async () => ((await call('GET', `/catalogue/products/${dal[0]['id']}`, undefined, auth)).json['variant'] as Json)['sellingPrice'];
    const typed = await call('POST', '/catalogue/products', { name: 'Dear', tax_class: 'GST5', selling_price: 70, mrp: 65 }, auth);
    expect([typed.status, above(typed.json)]).toEqual([400, [[undefined, 'selling_price', 'ABOVE_MRP']]]);
    expect((await call('PATCH', `/catalogue/products/${dal[0]['id']}`, { selling_price: 150.01 }, auth)).status).toBe(400);
    expect((await call('PATCH', `/catalogue/products/${dal[0]['id']}`, { mrp: 144 }, auth)).status).toBe(400);
    expect(above((await importRows('commit', [{ ...rows[0], selling_price: '151' }])).json)).toEqual([[1, 'selling_price', 'ABOVE_MRP']]);
    // A file without an MRP keeps the MRP the item has, so the new price is held against that one; by SKU in any case, and in the check before the import too.
    const { mrp: _unsaid, ...unsaid } = rows[0];
    for (const mode of ['validate', 'commit']) {
      const report = (await importRows(mode, [{ sku: 'T4', name: 'Sugar', unit: 'KG', tax_class: 'GST5', selling_price: '900' }, { ...unsaid, sku: 't1', selling_price: '151' }])).json;
      expect([above(report), report['updated']], mode).toEqual([[[2, 'selling_price', 'ABOVE_MRP']], 0]);
    }
    // An item found by its barcode alone.
    expect((await importRows('commit', [{ ...rows[1], mrp: '170' }])).json).toMatchObject({ updated: 1, errors: [] });
    const byBarcode = { name: 'Sunflower Oil 1L', unit: 'PCS', tax_class: '5', selling_price: '171', barcode: '8901030895487' };
    for (const mode of ['validate', 'commit']) {
      const found = await importRows(mode, [byBarcode]);
      expect([found.status, above(found.json)], mode).toEqual([200, [[1, 'selling_price', 'ABOVE_MRP']]]);
    }
    // One file that lowers an item's MRP in one row and raises its price in the next: refused whole.
    const twice = await importRows('commit', [{ sku: 'T2', name: 'Sunflower Oil 1L', unit: 'PCS', tax_class: '5', selling_price: '165', mrp: '166' }, { ...byBarcode, selling_price: '169' }]);
    expect([twice.status, above(twice.json)]).toEqual([400, [[2, 'selling_price', 'ABOVE_MRP']]]);
    expect(((await call('GET', '/catalogue/products?q=8901030895487', undefined, auth)).json as unknown as Json[])[0]['variant']).toMatchObject({ mrp: 170, sellingPrice: 165 });
    expect(await dalPrice()).toBe(145);
    // A SKU is taken as it is written: an underscore in the file is not "any letter" and never finds another item.
    expect((await importRows('commit', [{ sku: 'T_1', name: 'Other', unit: 'PCS', tax_class: 'GST5', selling_price: '9' }, { sku: 'TX1', name: 'Third', unit: 'PCS', tax_class: 'GST5', selling_price: '8' }])).json).toMatchObject({ created: 2, updated: 0 });
    expect((await importRows('commit', [{ sku: '__1', name: 'Fourth', unit: 'PCS', tax_class: 'GST5', selling_price: '7' }])).json).toMatchObject({ created: 1, updated: 0 });
    // Exactly the MRP is allowed, and so is a new MRP that covers the new price.
    expect((await importRows('commit', [{ ...unsaid, selling_price: '150' }])).json).toMatchObject({ updated: 1, errors: [] });
    expect((await importRows('commit', [{ ...rows[0], selling_price: '160', mrp: '165' }])).json).toMatchObject({ updated: 1, errors: [] });
    expect((await importRows('commit', [{ ...rows[0], selling_price: '145' }])).json).toMatchObject({ updated: 1, errors: [] });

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

  it('buys from suppliers: a bill is received into stock with batch and cost, returns reverse it, and dues always add up (AC-PUR-001 to 003)', async () => {
    const owner = await signIn(`7${suffix}7`);
    const auth = { authorization: `Bearer ${owner.token}` };
    const created = await call('POST', '/organisations', { legalName: 'Anbu Stores', tradeName: 'Anbu Stores', gstScheme: 'regular', gstin: '33PQRST5678K1Z2', stateCode: '33', ownerName: 'Anbu' }, auth);
    expect(created.status).toBe(201);
    const orgId = (created.json['organisation'] as Json)['id'] as string;
    const branchId = ((await call('GET', '/organisations/current', undefined, auth)).json['branches'] as Json[])[0]['id'] as string;
    const rice = (await call('POST', '/catalogue/products', { name: 'Ponni Rice', name_ta: 'பொன்னி அரிசி', unit: 'kg', tax_class: '5%', hsn: '1006', selling_price: 62.5, is_loose: true }, auth)).json;
    const soap = (await call('POST', '/catalogue/products', { name: 'Bath Soap 100 g', name_ta: 'குளியல் சோப்பு 100 கி', tax_class: '18%', selling_price: 30 }, auth)).json;
    const riceVariant = (rice['variant'] as Json)['id'] as string;
    const soapVariant = (soap['variant'] as Json)['id'] as string;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const post = (url: string, body: Json, headers = auth) => call('POST', `/purchases${url}`, body, headers);
    const onHand = async (variantId: string) => ((await call('GET', `/inventory/levels?branchId=${branchId}`, undefined, auth)).json as unknown as Json[]).find((r) => r['variantId'] === variantId)?.['onHand'];
    const dues = async (supplierId: string) => ((await call('GET', '/purchases/suppliers', undefined, auth)).json as unknown as Json[]).find((r) => r['id'] === supplierId)?.['dues'];

    // ---- suppliers: one in the State, one outside it, one unregistered ----
    const balaji = await post('/suppliers', { name: 'Sri Balaji Agencies', nameTa: 'ஸ்ரீ பாலாஜி ஏஜென்சீஸ்', phone: '044 2345 6789', gstin: '33aabcb1234d1z9', paymentTermsDays: 15, openingBalance: 1000 });
    expect(balaji.status).toBe(201);
    expect(balaji.json).toMatchObject({ gstin: '33AABCB1234D1Z9', gstScheme: 'regular', stateCode: '33', paymentTermsDays: 15, dues: 1000 });
    const balajiId = balaji.json['id'] as string;
    const kerala = await post('/suppliers', { name: 'Kerala Spices', gstin: '32AAACK4321E1Z7' });
    expect(kerala.json).toMatchObject({ stateCode: '32', gstScheme: 'regular', dues: 0 });
    const farmer = await post('/suppliers', { name: 'Local Farmer', phone: '9876501234' });
    expect(farmer.json).toMatchObject({ gstScheme: 'unregistered', stateCode: '33', gstin: null });
    expect((await post('/suppliers', { name: 'sri balaji agencies' })).json['code']).toBe('SUPPLIER_EXISTS');
    expect((await post('/suppliers', { name: 'Other', gstin: '33AABCB1234D1Z9' })).json['code']).toBe('GSTIN_EXISTS');
    expect(((await post('/suppliers', { name: 'Bad', gstin: 'NOTAGSTIN' })).json['errors'] as Json[]).map((e) => e['field'])).toContain('gstin');
    expect(((await post('/suppliers', { name: 'Bad', gstScheme: 'regular' })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['gstin']);
    expect(((await post('/suppliers', { name: 'Bad', gstin: '33AABCB9999D1Z9', stateCode: '29' })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['stateCode']);
    const renamed = await call('PATCH', `/purchases/suppliers/${farmer.json['id']}`, { paymentTermsDays: 7, phone: '9876501235' }, auth);
    expect(renamed.json).toMatchObject({ name: 'Local Farmer', paymentTermsDays: 7, phone: '9876501235' });

    // ---- what a bill would come to, without writing anything ----
    const lines = [
      { variantId: riceVariant, qty: 10, unitCost: 52.5, batchNo: 'R-01', expiryDate: '2028-06-30' },
      { variantId: soapVariant, qty: 24, unitCost: 20, discount: 12 },
    ];
    const preview = await post('/bills/preview', { branchId, supplierId: balajiId, billDate: today, roundOff: 0.5, lines });
    expect(preview.status).toBe(200);
    expect(preview.json).toMatchObject({ taxTreatment: 'gst', interState: false, grossValue: 1005, discountTotal: 12, taxableValue: 993, cgst: 55.25, sgst: 55.25, igst: 0, roundOff: 0.5, grandTotal: 1104 });
    expect(((await call('GET', '/purchases/bills', undefined, auth)).json as unknown as Json[]).length).toBe(0);
    expect(await onHand(riceVariant)).toBe(0);

    // ---- AC-PUR-001: the bill, the stock, the batch, the cost price and the supplier's ledger, in one step ----
    const bill = await post('/bills', { branchId, supplierId: balajiId, supplierInvoiceNo: 'INV-101', billDate: today, roundOff: 0.5, lines });
    expect(bill.status).toBe(201);
    const billId = bill.json['id'] as string;
    expect(bill.json).toMatchObject({ supplierInvoiceNo: 'INV-101', taxableValue: 993, grandTotal: 1104, returnedTotal: 0 });
    const billLines = bill.json['lines'] as Json[];
    expect(billLines[0]).toMatchObject({ lineNo: 1, name: 'Ponni Rice', qty: 10, taxRatePercent: 5, taxableValue: 525, cgst: 13.13, sgst: 13.13, lineTotal: 551.26, stockUnitCost: 52.5, batchNo: 'R-01', expiryDate: '2028-06-30', returnableQty: 10 });
    expect(billLines[1]).toMatchObject({ lineNo: 2, qty: 24, discount: 12, taxableValue: 468, cgst: 42.12, sgst: 42.12, lineTotal: 552.24, stockUnitCost: 19.5, batchNo: null });
    expect(await onHand(riceVariant)).toBe(10);
    expect(await onHand(soapVariant)).toBe(24);
    const riceLedger = (await call('GET', `/inventory/movements?variantId=${riceVariant}&branchId=${branchId}`, undefined, auth)).json as unknown as Json[];
    expect(riceLedger.map((m) => [m['reason'], m['qtyText'], m['refType']])).toEqual([['purchase', '+10', 'purchase_line']]);
    // A regular taxpayer takes credit for the tax, so the item costs what the bill says before tax.
    expect(((await call('GET', `/catalogue/products/${rice['id']}`, undefined, auth)).json['variant'] as Json)['costPrice']).toBe(52.5);
    expect(((await call('GET', `/catalogue/products/${soap['id']}`, undefined, auth)).json['variant'] as Json)['costPrice']).toBe(19.5);
    expect(await dues(balajiId)).toBe(2104);

    // The same bill cannot be entered twice, whatever the capitals; a batch keeps its dates; nothing is half-written.
    expect((await post('/bills', { branchId, supplierId: balajiId, supplierInvoiceNo: 'inv-101', billDate: today, lines })).json).toMatchObject({ code: 'DUPLICATE_BILL', billId });
    const clash = await post('/bills', { branchId, supplierId: balajiId, supplierInvoiceNo: 'INV-102', billDate: today, lines: [{ variantId: soapVariant, qty: 5, unitCost: 20 }, { variantId: riceVariant, qty: 5, unitCost: 50, batchNo: 'R-01', expiryDate: '2029-01-01' }] });
    expect(clash.status).toBe(409);
    expect(clash.json['code']).toBe('BATCH_MISMATCH');
    expect(await onHand(soapVariant)).toBe(24);
    expect(((await call('GET', '/purchases/bills', undefined, auth)).json as unknown as Json[]).length).toBe(1);

    // What the form must be told.
    const refused = async (body: Json) => ((await post('/bills', { branchId, supplierId: balajiId, supplierInvoiceNo: 'X-1', billDate: today, ...body })).json['errors'] as Json[]).map((e) => e['field']);
    expect(await refused({ lines: [{ variantId: soapVariant, qty: 1.5, unitCost: 20 }] })).toEqual(['lines.0.qty']); // pieces
    expect(await refused({ lines: [{ variantId: soapVariant, qty: 1, unitCost: 20, discount: 20.01 }] })).toEqual(['lines.0.discount']);
    expect(await refused({ lines: [{ variantId: orgId, qty: 1, unitCost: 20 }] })).toEqual(['lines.0.variantId']);
    expect(await refused({ lines: [{ variantId: soapVariant, qty: 1, unitCost: 20, expiryDate: '2028-01-01' }] })).toEqual(['lines.0.batchNo']);
    expect(await refused({ billDate: '2999-01-01', lines })).toEqual(['billDate']);
    expect(await refused({ lines: [] })).toEqual(['lines']);
    expect(await refused({ supplierInvoiceNo: '', lines })).toEqual(['supplierInvoiceNo']);

    // ---- another State: IGST. An unregistered supplier: no tax lines. Prices that already hold the tax. ----
    const fromKerala = await post('/bills', { branchId, supplierId: kerala.json['id'], supplierInvoiceNo: 'K/77', billDate: today, lines: [{ variantId: soapVariant, qty: 10, unitCost: 20 }] });
    expect(fromKerala.json).toMatchObject({ interState: true, taxableValue: 200, cgst: 0, sgst: 0, igst: 36, grandTotal: 236 });
    const fromFarmer = await post('/bills', { branchId, supplierId: farmer.json['id'], supplierInvoiceNo: '12', billDate: today, lines: [{ variantId: riceVariant, qty: 20, unitCost: 48 }] });
    expect(fromFarmer.json).toMatchObject({ taxTreatment: 'none', taxableValue: 960, cgst: 0, sgst: 0, igst: 0, grandTotal: 960 });
    expect(((await post('/bills', { branchId, supplierId: farmer.json['id'], supplierInvoiceNo: '13', billDate: today, taxTreatment: 'gst', lines: [{ variantId: riceVariant, qty: 1, unitCost: 48 }] })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['taxTreatment']);
    const inclusive = await post('/bills', { branchId, supplierId: balajiId, supplierInvoiceNo: 'INV-103', billDate: today, pricesIncludeTax: true, lines: [{ variantId: riceVariant, qty: 2, unitCost: 105 }] });
    expect(inclusive.json).toMatchObject({ pricesIncludeTax: true, taxableValue: 200, cgst: 5, sgst: 5, grandTotal: 210 });
    expect(await onHand(riceVariant)).toBe(32);
    expect(await onHand(soapVariant)).toBe(34);
    expect(await dues(balajiId)).toBe(2314);

    // ---- AC-PUR-002: a return takes the stock back out and tells the supplier's ledger which bill it belongs to ----
    const riceLineId = billLines[0]['id'] as string;
    const soapLineId = billLines[1]['id'] as string;
    const back = await post(`/bills/${billId}/returns`, { returnDate: today, reference: 'DN-1', reason: 'Damp bags', lines: [{ lineId: riceLineId, qty: 4 }] });
    expect(back.status).toBe(201);
    expect(back.json).toMatchObject({ returnedTotal: 220.5 });
    expect((back.json['lines'] as Json[])[0]).toMatchObject({ returnedQty: 4, returnableQty: 6 });
    expect((back.json['returns'] as Json[])[0]).toMatchObject({ reference: 'DN-1', reason: 'Damp bags', total: 220.5 });
    expect(await onHand(riceVariant)).toBe(28);
    expect(await dues(balajiId)).toBe(2093.5);
    const afterReturn = (await call('GET', `/inventory/movements?variantId=${riceVariant}&branchId=${branchId}`, undefined, auth)).json as unknown as Json[];
    expect([afterReturn[0]['reason'], afterReturn[0]['qtyText'], afterReturn[0]['refType'], afterReturn[0]['note']]).toEqual(['purchase_return', '−4', 'purchase_return_line', 'Damp bags']);
    const statement = (await call('GET', `/purchases/suppliers/${balajiId}/ledger`, undefined, auth)).json;
    const entries = statement['entries'] as Json[];
    expect(entries.map((e) => [e['type'], e['amount'], e['balance']])).toEqual([
      ['opening', 1000, 1000],
      ['bill', 1104, 2104],
      ['bill', 210, 2314],
      ['return', -220.5, 2093.5],
    ]);
    expect(entries[3]).toMatchObject({ refType: 'purchase_return', refId: (back.json['returns'] as Json[])[0]['id'], note: 'DN-1' });
    expect(entries[1]).toMatchObject({ refType: 'purchase_bill', refId: billId, note: 'INV-101' });
    // More than is left is refused; the rest goes back and the two parts add up to the line exactly.
    expect(((await post(`/bills/${billId}/returns`, { lines: [{ lineId: riceLineId, qty: 6.001 }] })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['lines.0.qty']);
    expect(((await post(`/bills/${billId}/returns`, { lines: [{ lineId: riceLineId, qty: 1 }, { lineId: riceLineId, qty: 1 }] })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['lines.1.lineId']);
    const rest = await post(`/bills/${billId}/returns`, { lines: [{ lineId: riceLineId, qty: 6 }] });
    expect(rest.json).toMatchObject({ returnedTotal: 551.26 });
    expect((rest.json['lines'] as Json[])[0]).toMatchObject({ returnedQty: 10, returnableQty: 0 });
    expect(await dues(balajiId)).toBe(1762.74);

    // A shop that blocks negative stock cannot send back what is no longer on the shelf.
    expect((await call('POST', '/inventory/adjustments', { branchId, variantId: soapVariant, reason: 'wastage', quantity: 30 }, auth)).json).toMatchObject({ onHand: 4 });
    expect((await call('PUT', '/settings/inventory.negative_stock', { value: 'block' }, auth)).status).toBe(200);
    expect((await post(`/bills/${billId}/returns`, { lines: [{ lineId: soapLineId, qty: 5 }] })).json['code']).toBe('NEGATIVE_STOCK');
    expect((await post(`/bills/${billId}/returns`, { lines: [{ lineId: soapLineId, qty: 4 }] })).status).toBe(201);
    expect(await onHand(soapVariant)).toBe(0);

    // ---- AC-PUR-003: payments; what is owed is always bills minus payments and returns (plus the opening balance) ----
    const pay = (supplierId: string, body: Json, headers = auth) => post(`/suppliers/${supplierId}/payments`, body, headers);
    expect((await pay(balajiId, { amount: 500, mode: 'cash', reference: 'Receipt 88' })).json).toMatchObject({ amount: 500 });
    expect(((await pay(balajiId, { amount: 0, mode: 'cash' })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['amount']);
    expect(((await pay(balajiId, { amount: 10, mode: 'barter' })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['mode']);
    expect(((await pay(balajiId, { amount: 10, mode: 'upi', billId: fromKerala.json['id'] })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['billId']);
    expect((await pay(balajiId, { amount: 300.25, mode: 'upi', billId })).status).toBe(201);
    const soapBack = ((await call('GET', `/purchases/bills/${billId}`, undefined, auth)).json['returnedTotal'] as number) - 551.26;
    const final = (await call('GET', `/purchases/suppliers/${balajiId}/ledger`, undefined, auth)).json;
    const byType = (type: string) => (final['entries'] as Json[]).filter((e) => e['type'] === type).reduce((sum, e) => sum + Math.round((e['amount'] as number) * 100), 0);
    expect(byType('bill')).toBe(110400 + 21000);
    expect(byType('payment')).toBe(-80025);
    expect(byType('return')).toBe(-Math.round((551.26 + soapBack) * 100));
    expect(Math.round((final['dues'] as number) * 100)).toBe(byType('opening') + byType('bill') + byType('payment') + byType('return'));
    expect(await dues(balajiId)).toBe(final['dues']);
    // Paying more than is owed leaves an advance with the supplier.
    expect((await pay(farmer.json['id'] as string, { amount: 1000, mode: 'cash' })).json).toMatchObject({ dues: -40 });

    // ---- who may do what ----
    const invite = async (phone: string, role: string) => {
      expect((await call('POST', '/users', { name: role, phone, role }, auth)).status).toBe(201);
      return { authorization: `Bearer ${(await signIn(phone)).token}`, 'x-org-id': orgId };
    };
    const manager = await invite(`7${suffix}1`, 'manager');
    const accountant = await invite(`7${suffix}2`, 'accountant');
    const cashier = await invite(`7${suffix}3`, 'cashier');
    expect((await post('/bills', { branchId, supplierId: balajiId, supplierInvoiceNo: 'INV-104', billDate: today, lines: [{ variantId: soapVariant, qty: 6, unitCost: 21 }] }, manager)).status).toBe(201);
    expect((await pay(balajiId, { amount: 1, mode: 'cash' }, manager)).status).toBe(201);
    expect((await call('GET', '/purchases/bills', undefined, accountant)).status).toBe(200);
    expect((await call('GET', `/purchases/suppliers/${balajiId}/ledger`, undefined, accountant)).status).toBe(200);
    expect((await post('/bills', { branchId, supplierId: balajiId, supplierInvoiceNo: 'INV-105', billDate: today, lines: [{ variantId: soapVariant, qty: 1, unitCost: 21 }] }, accountant)).status).toBe(403);
    expect((await post('/suppliers', { name: 'Nope' }, accountant)).status).toBe(403);
    expect((await pay(balajiId, { amount: 1, mode: 'cash' }, accountant)).status).toBe(403);
    expect((await call('GET', '/purchases/suppliers', undefined, cashier)).status).toBe(403);
    expect((await call('GET', `/purchases/bills/${billId}`, undefined, cashier)).status).toBe(403);

    // ---- another shop sees none of it; history cannot be edited; every step is in the audit log ----
    const other = await signIn(`8${suffix}7`);
    const authOther = { authorization: `Bearer ${other.token}` };
    expect((await call('POST', '/organisations', { legalName: 'Next Door Stores', tradeName: 'Next Door Stores', gstScheme: 'unregistered' }, authOther)).status).toBe(201);
    expect((await call('GET', `/purchases/bills/${billId}`, undefined, authOther)).status).toBe(404);
    expect((await call('GET', `/purchases/suppliers/${balajiId}/ledger`, undefined, authOther)).status).toBe(404);
    expect(((await call('GET', '/purchases/suppliers', undefined, authOther)).json as unknown as Json[]).length).toBe(0);
    expect((await call('POST', `/purchases/bills/${billId}/returns`, { lines: [{ lineId: soapLineId, qty: 1 }] }, authOther)).status).toBe(404);
    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      const inOrg = <T>(run: Parameters<typeof withTenant<T>>[2]) => withTenant(handle.db, { orgId }, run);
      await expect(inOrg((tx) => tx.execute(sql`UPDATE purchase.purchase_bill SET grand_total = 1 WHERE id = ${billId}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`DELETE FROM purchase.purchase_line WHERE bill_id = ${billId}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE purchase.supplier_ledger_entry SET amount = 1 WHERE supplier_id = ${balajiId}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`DELETE FROM purchase.supplier_payment WHERE supplier_id = ${balajiId}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`DELETE FROM purchase.supplier WHERE id = ${balajiId}`))).rejects.toThrow();
      const keys = (await inOrg((tx) => tx.select({ entity: auditLog.entity, action: auditLog.action }).from(auditLog).where(eq(auditLog.orgId, orgId)))).map((r) => `${r.entity}:${r.action}`);
      for (const key of ['supplier:create', 'supplier:update', 'purchase_bill:receive', 'purchase_return:create', 'supplier_payment:create']) expect(keys).toContain(key);
      // The stock ledger and the on-hand agree, item by item, after everything above.
      const drift = await inOrg((tx) =>
        tx.execute(sql`SELECT s.variant_id FROM inventory.stock_snapshot s JOIN (SELECT location_id, variant_id, sum(qty_delta) AS total FROM inventory.stock_movement GROUP BY 1, 2) m USING (location_id, variant_id) WHERE s.qty_on_hand <> m.total`),
      );
      expect(drift.rows).toEqual([]);
    } finally {
      await handle.close();
    }
  }, 60_000);

  it('counts the tax as cost in a shop that cannot take credit for it (ADR-015)', async () => {
    const owner = await signIn(`7${suffix}8`);
    const auth = { authorization: `Bearer ${owner.token}` };
    expect((await call('POST', '/organisations', { legalName: 'Kani Stores', tradeName: 'Kani Stores', gstScheme: 'unregistered' }, auth)).status).toBe(201);
    const branchId = ((await call('GET', '/organisations/current', undefined, auth)).json['branches'] as Json[])[0]['id'] as string;
    const soap = (await call('POST', '/catalogue/products', { name: 'Bath Soap 100 g', tax_class: '18%', selling_price: 150 }, auth)).json;
    const supplier = (await call('POST', '/purchases/suppliers', { name: 'Sri Balaji Agencies', gstin: '33AABCB1234D1Z9' }, auth)).json;
    const bill = await call('POST', '/purchases/bills', { branchId, supplierId: supplier['id'], supplierInvoiceNo: 'INV-900', lines: [{ variantId: (soap['variant'] as Json)['id'], qty: 10, unitCost: 100 }] }, auth);
    expect(bill.status).toBe(201);
    expect(bill.json).toMatchObject({ taxableValue: 1000, cgst: 90, sgst: 90, grandTotal: 1180 });
    expect((bill.json['lines'] as Json[])[0]).toMatchObject({ stockUnitCost: 118 });
    expect(((await call('GET', `/catalogue/products/${soap['id']}`, undefined, auth)).json['variant'] as Json)['costPrice']).toBe(118);
  });

  it('puts mistakes right without editing history: a wrong bill is cancelled and entered again, a wrong balance is corrected, and two people saving at once get a plain answer (ADR-015)', async () => {
    const owner = await signIn(`7${suffix}9`);
    const auth = { authorization: `Bearer ${owner.token}` };
    const created = await call('POST', '/organisations', { legalName: 'Selvam Stores', tradeName: 'Selvam Stores', gstScheme: 'regular', gstin: '33LMNOP4321Q1Z6', stateCode: '33', ownerName: 'Selvam' }, auth);
    expect(created.status).toBe(201);
    const orgId = (created.json['organisation'] as Json)['id'] as string;
    const branchId = ((await call('GET', '/organisations/current', undefined, auth)).json['branches'] as Json[])[0]['id'] as string;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const post = (url: string, body: Json, headers = auth) => call('POST', `/purchases${url}`, body, headers);
    const oil = (await call('POST', '/catalogue/products', { name: 'Gingelly Oil 1 L', name_ta: 'நல்லெண்ணெய் 1 லி', tax_class: '5%', selling_price: 320, cost_price: 250 }, auth)).json;
    const oilVariant = (oil['variant'] as Json)['id'] as string;
    const onHand = async () => ((await call('GET', `/inventory/levels?branchId=${branchId}`, undefined, auth)).json as unknown as Json[]).find((r) => r['variantId'] === oilVariant)?.['onHand'];
    const cost = async () => ((await call('GET', `/catalogue/products/${oil['id']}`, undefined, auth)).json['variant'] as Json)['costPrice'];
    const supplier = await post('/suppliers', { name: 'Sakthi Traders', gstin: '33AAGFS1234H1Z5', openingBalance: 100 });
    expect(supplier.status).toBe(201);
    const supplierId = supplier.json['id'] as string;
    const dues = async () => ((await call('GET', '/purchases/suppliers', undefined, auth)).json as unknown as Json[]).find((r) => r['id'] === supplierId)?.['dues'];
    const buy = (invoiceNo: string, qty: number, unitCost: number, extra: Json = {}, headers = auth) =>
      post('/bills', { branchId, supplierId, supplierInvoiceNo: invoiceNo, billDate: today, lines: [{ variantId: oilVariant, qty, unitCost }], ...extra }, headers);
    const cancel = (billId: unknown, body: Json, headers = auth) => post(`/bills/${String(billId)}/cancel`, body, headers);

    // ---- a bill typed wrongly: 100 where the supplier's bill says 10 ----
    const wrong = await buy('INV-7', 100, 260.37, { roundOff: 0.14 });
    expect(wrong.status).toBe(201);
    expect(wrong.json).toMatchObject({ taxableValue: 26037, roundOff: 0.14, cancelledAt: null, cancelReason: null });
    const wrongTotal = wrong.json['grandTotal'] as number;
    expect(await onHand()).toBe(100);
    expect(await cost()).toBe(260.37);
    expect(await dues()).toBe(Math.round((100 + wrongTotal) * 100) / 100);

    // It cannot be cancelled without saying why.
    expect(((await cancel(wrong.json['id'], {})).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['reason']);
    expect(((await cancel(wrong.json['id'], { reason: 'x' })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['reason']);
    expect(await onHand()).toBe(100);

    // Cancelled: the goods leave stock again, the cost price is what it was, the whole total (round-off too) is off the account.
    const cancelled = await cancel(wrong.json['id'], { reason: 'Typed 100 for 10' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.json).toMatchObject({ id: wrong.json['id'], cancelReason: 'Typed 100 for 10', cancelledBy: 'Selvam', grandTotal: wrongTotal });
    expect(cancelled.json['cancelledAt']).toBeTruthy();
    expect((cancelled.json['lines'] as Json[])[0]).toMatchObject({ qty: 100, returnedQty: 0, returnableQty: 0 });
    expect(await onHand()).toBe(0);
    expect(await cost()).toBe(250);
    expect(await dues()).toBe(100);
    const moves = (await call('GET', `/inventory/movements?variantId=${oilVariant}&branchId=${branchId}`, undefined, auth)).json as unknown as Json[];
    expect(moves.map((m) => [m['reason'], m['qtyText'], m['refType'], m['note']])).toEqual([
      ['purchase', '−100', 'purchase_line', 'Typed 100 for 10'],
      ['purchase', '+100', 'purchase_line', null],
    ]);
    const statement = ((await call('GET', `/purchases/suppliers/${supplierId}/ledger`, undefined, auth)).json['entries'] as Json[]).map((e) => [e['type'], e['amount'], e['balance']]);
    expect(statement).toEqual([
      ['opening', 100, 100],
      ['bill', wrongTotal, Math.round((100 + wrongTotal) * 100) / 100],
      ['cancellation', -wrongTotal, 100],
    ]);
    // A cancelled bill stays to be read, and nothing more can be done with it.
    expect((await call('GET', `/purchases/bills/${String(wrong.json['id'])}`, undefined, auth)).json).toMatchObject({ cancelReason: 'Typed 100 for 10' });
    expect((await cancel(wrong.json['id'], { reason: 'Again' })).json['code']).toBe('BILL_CANCELLED');
    expect((await post(`/bills/${String(wrong.json['id'])}/returns`, { lines: [{ lineId: (wrong.json['lines'] as Json[])[0]['id'], qty: 1 }] })).json['code']).toBe('BILL_CANCELLED');

    // ---- the same number, entered again as the supplier's bill really reads ----
    const right = await buy('inv-7', 10, 260.37);
    expect(right.status).toBe(201);
    expect(await onHand()).toBe(10);
    expect(await cost()).toBe(260.37);
    expect((await buy('INV-7', 10, 260.37)).json).toMatchObject({ code: 'DUPLICATE_BILL', billId: right.json['id'] });
    const listed = (await call('GET', '/purchases/bills', undefined, auth)).json as unknown as Json[];
    expect(listed.map((b) => [String(b['supplierInvoiceNo']).toUpperCase(), Boolean(b['cancelledAt'])]).sort()).toEqual([
      ['INV-7', false],
      ['INV-7', true],
    ]);

    // Goods that really went back are a return; a bill with returns is not cancelled.
    expect((await post(`/bills/${String(right.json['id'])}/returns`, { lines: [{ lineId: (right.json['lines'] as Json[])[0]['id'], qty: 2 }] })).status).toBe(201);
    expect((await cancel(right.json['id'], { reason: 'Second thoughts' })).json['code']).toBe('BILL_HAS_RETURNS');
    expect(await onHand()).toBe(8);

    // A cancelled bill gives the cost price back only when it was the last to set it.
    const earlier = await buy('INV-8', 5, 255);
    const later = await buy('INV-9', 5, 270);
    expect(await cost()).toBe(270);
    expect((await cancel(earlier.json['id'], { reason: 'Entered against the wrong supplier' })).status).toBe(200);
    expect(await cost()).toBe(270);
    expect(await onHand()).toBe(13);

    // ---- who may cancel ----
    const invite = async (phone: string, role: string) => {
      expect((await call('POST', '/users', { name: role, phone, role }, auth)).status).toBe(201);
      return { authorization: `Bearer ${(await signIn(phone)).token}`, 'x-org-id': orgId };
    };
    const manager = await invite(`7${suffix}4`, 'manager');
    const accountant = await invite(`7${suffix}5`, 'accountant');
    expect((await cancel(later.json['id'], { reason: 'Not ours' }, accountant)).status).toBe(403);
    expect((await cancel(later.json['id'], { reason: 'Not ours' }, manager)).status).toBe(200);
    // Before INV-9 the item cost 255.
    expect(await cost()).toBe(255);
    expect(await onHand()).toBe(8);
    // Another shop cannot even see the bill.
    const outsider = { authorization: `Bearer ${(await signIn(`7${suffix}6`)).token}` };
    expect((await call('POST', '/organisations', { legalName: 'Other Stores', tradeName: 'Other Stores', gstScheme: 'unregistered' }, outsider)).status).toBe(201);
    expect((await cancel(right.json['id'], { reason: 'Not mine' }, outsider)).status).toBe(404);

    // A shop that blocks negative stock cannot cancel a bill whose goods are already gone.
    const sold = await buy('INV-10', 6, 262);
    expect((await call('POST', '/inventory/adjustments', { branchId, variantId: oilVariant, reason: 'wastage', quantity: 10 }, auth)).json).toMatchObject({ onHand: 4 });
    expect((await call('PUT', '/settings/inventory.negative_stock', { value: 'block' }, auth)).status).toBe(200);
    expect((await cancel(sold.json['id'], { reason: 'Typed twice' })).json).toMatchObject({ code: 'NEGATIVE_STOCK', onHand: 4, after: -2 });
    expect((await call('GET', `/purchases/bills/${String(sold.json['id'])}`, undefined, auth)).json).toMatchObject({ cancelledAt: null });
    expect(await onHand()).toBe(4);

    // ---- a balance corrected by the owner, with the reason; never by editing a row ----
    const adjust = (body: Json, headers = auth) => post(`/suppliers/${supplierId}/adjustments`, body, headers);
    const before = (await dues()) as number;
    const corrected = await adjust({ amount: -50.5, note: 'Discount agreed on the phone' });
    expect(corrected.status).toBe(201);
    expect(corrected.json).toMatchObject({ amount: -50.5, dues: Math.round((before - 50.5) * 100) / 100 });
    expect(((await adjust({ amount: 0, note: 'Nothing' })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['amount']);
    expect(((await adjust({ amount: 10 })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['note']);
    expect(((await adjust({ amount: 10, note: 'Tomorrow', date: '2999-01-01' })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['date']);
    expect((await adjust({ amount: 10, note: 'Not allowed' }, manager)).status).toBe(403);
    expect((await adjust({ amount: 10, note: 'Not allowed' }, accountant)).status).toBe(403);
    const ledger = (await call('GET', `/purchases/suppliers/${supplierId}/ledger`, undefined, auth)).json;
    const entries = ledger['entries'] as Json[];
    expect(entries[entries.length - 1]).toMatchObject({ type: 'adjustment', amount: -50.5, note: 'Discount agreed on the phone' });
    const paise = (type: string) => entries.filter((e) => e['type'] === type).reduce((sum, e) => sum + Math.round((e['amount'] as number) * 100), 0);
    expect(Math.round((ledger['dues'] as number) * 100)).toBe(paise('opening') + paise('bill') + paise('cancellation') + paise('return') + paise('payment') + paise('adjustment'));

    // ---- two people saving at the same moment ----
    expect((await call('PUT', '/settings/inventory.negative_stock', { value: 'allow' }, auth)).status).toBe(200);
    const twice = await Promise.all([buy('INV-20', 3, 261), buy('INV-20', 3, 261)]);
    expect(twice.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(twice.find((r) => r.status === 409)?.json['code']).toBe('DUPLICATE_BILL');
    expect(await onHand()).toBe(7);
    const sameName = await Promise.all([post('/suppliers', { name: 'Twin Traders' }), post('/suppliers', { name: 'twin traders' })]);
    expect(sameName.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(sameName.find((r) => r.status === 409)?.json['code']).toBe('SUPPLIER_EXISTS');
    // Two returns of 6 out of 10: the second is worked out after the first, and is refused.
    const ten = await buy('INV-21', 10, 261);
    const tenLine = (ten.json['lines'] as Json[])[0]['id'];
    const both = await Promise.all([1, 2].map(() => post(`/bills/${String(ten.json['id'])}/returns`, { lines: [{ lineId: tenLine, qty: 6 }] })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(((await call('GET', `/purchases/bills/${String(ten.json['id'])}`, undefined, auth)).json['lines'] as Json[])[0]).toMatchObject({ returnedQty: 6, returnableQty: 4 });
    // A return and a cancellation of the same bill: one of them, never both.
    const torn = await buy('INV-22', 4, 261);
    const [asReturn, asCancel] = await Promise.all([
      post(`/bills/${String(torn.json['id'])}/returns`, { lines: [{ lineId: (torn.json['lines'] as Json[])[0]['id'], qty: 1 }] }),
      cancel(torn.json['id'], { reason: 'Entered twice' }),
    ]);
    expect([asReturn.status, asCancel.status]).toSatisfy((pair: number[]) => (pair[0] === 201 && pair[1] === 409) || (pair[0] === 409 && pair[1] === 200));
    expect(asReturn.status === 201 ? asCancel.json['code'] : asReturn.json['code']).toBe(asReturn.status === 201 ? 'BILL_HAS_RETURNS' : 'BILL_CANCELLED');
    // Two bills with the same two items in opposite order do not lock each other out.
    const salt = (await call('POST', '/catalogue/products', { name: 'Salt 1 kg', tax_class: '5%', selling_price: 25 }, auth)).json;
    const saltVariant = (salt['variant'] as Json)['id'] as string;
    const crossed = await Promise.all([
      post('/bills', { branchId, supplierId, supplierInvoiceNo: 'INV-30', billDate: today, lines: [{ variantId: oilVariant, qty: 1, unitCost: 261 }, { variantId: saltVariant, qty: 1, unitCost: 18 }] }),
      post('/bills', { branchId, supplierId, supplierInvoiceNo: 'INV-31', billDate: today, lines: [{ variantId: saltVariant, qty: 1, unitCost: 18 }, { variantId: oilVariant, qty: 1, unitCost: 261 }] }),
    ]);
    expect(crossed.map((r) => r.status)).toEqual([201, 201]);

    // ---- the database itself keeps a cancellation final, and the books still agree ----
    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      const inOrg = <T>(run: Parameters<typeof withTenant<T>>[2]) => withTenant(handle.db, { orgId }, run);
      await expect(inOrg((tx) => tx.execute(sql`UPDATE purchase.purchase_bill SET cancel_reason = 'Something else' WHERE id = ${wrong.json['id']}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE purchase.purchase_bill SET cancelled_at = NULL, cancel_reason = NULL WHERE id = ${wrong.json['id']}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE purchase.purchase_bill SET supplier_invoice_no = 'INV-99' WHERE id = ${right.json['id']}`))).rejects.toThrow();
      const keys = (await inOrg((tx) => tx.select({ entity: auditLog.entity, action: auditLog.action }).from(auditLog).where(eq(auditLog.orgId, orgId)))).map((r) => `${r.entity}:${r.action}`);
      for (const key of ['purchase_bill:receive', 'purchase_bill:cancel', 'supplier_ledger_entry:adjust']) expect(keys).toContain(key);
      const drift = await inOrg((tx) =>
        tx.execute(sql`SELECT s.variant_id FROM inventory.stock_snapshot s JOIN (SELECT location_id, variant_id, sum(qty_delta) AS total FROM inventory.stock_movement GROUP BY 1, 2) m USING (location_id, variant_id) WHERE s.qty_on_hand <> m.total`),
      );
      expect(drift.rows).toEqual([]);
      // What the stock ledger says was bought is what the bills that still count say.
      const bought = await inOrg((tx) =>
        tx.execute(sql`SELECT
          (SELECT coalesce(sum(qty_delta), 0) FROM inventory.stock_movement WHERE reason = 'purchase' AND variant_id = ${oilVariant}) AS ledger,
          (SELECT coalesce(sum(l.qty), 0) FROM purchase.purchase_line l JOIN purchase.purchase_bill b ON b.id = l.bill_id WHERE b.cancelled_at IS NULL AND l.variant_id = ${oilVariant}) AS bills`),
      );
      expect(Number(bought.rows[0]['ledger'])).toBe(Number(bought.rows[0]['bills']));
    } finally {
      await handle.close();
    }
  }, 90_000);

  it('keeps stock by batch: first-expiring first, expired batches flagged and written off, counts by batch, and a split that always adds up (AC-INV-004, ADR-017)', async () => {
    const owner = await signIn(`9${suffix}1`);
    const auth = { authorization: `Bearer ${owner.token}` };
    const created = await call('POST', '/organisations', { legalName: 'Kavi Maligai', tradeName: 'Kavi Maligai', gstScheme: 'regular', gstin: '33KAVIM4321B1Z4', stateCode: '33', ownerName: 'Kavi' }, auth);
    expect(created.status).toBe(201);
    const orgId = (created.json['organisation'] as Json)['id'] as string;
    const branchId = ((await call('GET', '/organisations/current', undefined, auth)).json['branches'] as Json[])[0]['id'] as string;
    const today = todayInIndia();
    const day = (offset: number) => addDays(today, offset);

    // ---- "kept by batch" is a switch on the product ----
    const milk = (await call('POST', '/catalogue/products', { name: 'Milk 500 ml', name_ta: 'பால் 500 மி.லி', tax_class: 'NIL', selling_price: 30, track_batches: true }, auth)).json;
    expect(milk['trackBatches']).toBe(true);
    const milkVariant = (milk['variant'] as Json)['id'] as string;
    const dal = (await call('POST', '/catalogue/products', { name: 'Toor Dal', name_ta: 'துவரம் பருப்பு', unit: 'kg', tax_class: '5%', selling_price: 140, is_loose: true }, auth)).json;
    expect(dal['trackBatches']).toBe(false);
    const dalVariant = (dal['variant'] as Json)['id'] as string;
    expect((await call('PATCH', `/catalogue/products/${milk['id']}`, { selling_price: 31 }, auth)).json['trackBatches']).toBe(true); // a change that does not mention it keeps it
    expect((await call('PATCH', `/catalogue/products/${milk['id']}`, { track_batches: false }, auth)).json['trackBatches']).toBe(false);
    expect((await call('PATCH', `/catalogue/products/${milk['id']}`, { track_batches: 'yes' }, auth)).json['trackBatches']).toBe(true);
    expect(((await call('PATCH', `/catalogue/products/${milk['id']}`, { track_batches: 'sometimes' }, auth)).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['track_batches']);
    // The import file can say it too; a file that does not say leaves the item as it is.
    const milkRow = { sku: (milk['variant'] as Json)['sku'], name: 'Milk 500 ml', tax_class: 'NIL', selling_price: '31' };
    const reimport = async (row: Json) => {
      expect((await call('POST', '/catalogue/products/import', { mode: 'commit', rows: [row] }, auth)).json).toMatchObject({ created: 0, updated: 1, errors: [] });
      return (await call('GET', `/catalogue/products/${milk['id']}`, undefined, auth)).json['trackBatches'];
    };
    expect(await reimport(milkRow)).toBe(true);
    expect(await reimport({ ...milkRow, track_batches: 'no' })).toBe(false);
    expect(await reimport({ ...milkRow, track_batches: 'yes' })).toBe(true);

    const batches = async (variantId: string, extra = '', headers = auth) => call('GET', `/inventory/batches?variantId=${variantId}&branchId=${branchId}${extra}`, undefined, headers);
    const split = async (variantId: string) => {
      const view = (await batches(variantId)).json;
      return { onHand: view['onHand'], withoutBatch: view['withoutBatch'], batches: (view['batches'] as Json[]).map((b) => [b['batchNo'], b['onHand'], b['state']]) };
    };
    const adjust = (body: Json, headers = auth) => call('POST', '/inventory/adjustments', { branchId, ...body }, headers);
    const expiry = async (extra = '', headers = auth) => call('GET', `/inventory/expiry?branchId=${branchId}${extra}`, undefined, headers);
    const curdBatchIdOf = (batchNo: string, view: { json: Json }) => ((view.json['batches'] as Json[]).find((b) => b['batchNo'] === batchNo) as Json)['batchId'] as string;

    // ---- a purchase brings the batches; an item kept by batch cannot arrive without one ----
    const supplier = await call('POST', '/purchases/suppliers', { name: 'Aavin Agency', gstin: '33AAAGA1234H1Z5' }, auth);
    expect(supplier.status).toBe(201);
    const buy = (invoiceNo: string, lines: Json[]) => call('POST', '/purchases/bills', { branchId, supplierId: supplier.json['id'], supplierInvoiceNo: invoiceNo, billDate: today, lines }, auth);
    expect(((await buy('INV-B0', [{ variantId: milkVariant, qty: 10, unitCost: 20 }])).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['lines.0.batchNo']);
    const bill = await buy('INV-B1', [
      { variantId: milkVariant, qty: 20, unitCost: 20, batchNo: 'M-LATE', expiryDate: day(90) },
      { variantId: milkVariant, qty: 6, unitCost: 20, batchNo: 'M-OLD', mfgDate: day(-10), expiryDate: day(-3) },
      { variantId: milkVariant, qty: 10, unitCost: 20, batchNo: 'M-SOON', expiryDate: day(5) },
      { variantId: dalVariant, qty: 10, unitCost: 100 },
      { variantId: dalVariant, qty: 5.5, unitCost: 100, batchNo: 'D-NODATE' },
    ]);
    expect(bill.status).toBe(201);
    const soonLineId = ((bill.json['lines'] as Json[]).find((l) => l['batchNo'] === 'M-SOON') as Json)['id'] as string;

    // ---- stock by batch, first-expiring first, whatever order the batches arrived in ----
    const view = (await batches(milkVariant)).json;
    expect(view).toMatchObject({ variantId: milkVariant, name: 'Milk 500 ml', trackBatches: true, today, alertDays: 30, onHand: 36, onHandText: '36', withoutBatch: 0 });
    expect((view['batches'] as Json[]).map((b) => [b['batchNo'], b['expiryDate'], b['onHand'], b['state'], b['daysLeft']])).toEqual([
      ['M-OLD', day(-3), 6, 'expired', -3],
      ['M-SOON', day(5), 10, 'expiring', 5],
      ['M-LATE', day(90), 20, 'fresh', 90],
    ]);
    expect((view['batches'] as Json[])[0]).toMatchObject({ mfgDate: day(-10), costPrice: 20, onHandText: '6' });
    const ids = Object.fromEntries((view['batches'] as Json[]).map((b) => [b['batchNo'], b['batchId']])) as Record<string, string>;
    expect(view['plan']).toBeUndefined();

    // AC-INV-004: the earliest expiry is suggested first; a batch past its date is never suggested and is always reported.
    const plan12 = (await batches(milkVariant, '&qty=12')).json['plan'] as Json;
    expect((plan12['take'] as Json[]).map((x) => [x['batchNo'], x['qty']])).toEqual([['M-SOON', 10], ['M-LATE', 2]]);
    expect(plan12).toMatchObject({ qty: 12, fromWithoutBatch: 0, short: 0 });
    expect((plan12['expired'] as Json[]).map((x) => [x['batchNo'], x['onHand'], x['daysLeft']])).toEqual([['M-OLD', 6, -3]]);
    const plan1 = (await batches(milkVariant, '&qty=1')).json['plan'] as Json;
    expect((plan1['take'] as Json[]).map((x) => [x['batchNo'], x['qty']])).toEqual([['M-SOON', 1]]);
    expect((plan1['expired'] as Json[]).map((x) => x['batchNo'])).toEqual(['M-OLD']); // reported even when the first good batch covers it
    // The six expired ones are on the shelf, and still not offered: 40 asked, 30 can be sold.
    expect((await batches(milkVariant, '&qty=40')).json['plan']).toMatchObject({ short: 10, fromWithoutBatch: 0 });
    for (const bad of ['&qty=0', '&qty=-1', '&qty=1.5', '&qty=lots']) expect(((await batches(milkVariant, bad)).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['qty']);
    expect((await call('GET', `/inventory/batches?variantId=${orgId}&branchId=${branchId}`, undefined, auth)).json['code']).toBe('PRODUCT_NOT_FOUND');

    // An item that is not kept by batch may still have batches, and stock without one.
    expect(await split(dalVariant)).toEqual({ onHand: 15.5, withoutBatch: 10, batches: [['D-NODATE', 5.5, 'no_date']] });
    const dalPlan = (await batches(dalVariant, '&qty=7')).json['plan'] as Json;
    expect((dalPlan['take'] as Json[]).map((x) => [x['batchNo'], x['qty']])).toEqual([['D-NODATE', 5.5]]);
    expect(dalPlan).toMatchObject({ fromWithoutBatch: 1.5, short: 0 });
    expect((await batches(dalVariant, '&qty=20')).json['plan']).toMatchObject({ fromWithoutBatch: 10, short: 4.5 });

    // The stock list says, item by item, what is past its date and what is near it.
    const levels = (await call('GET', `/inventory/levels?branchId=${branchId}`, undefined, auth)).json as unknown as Json[];
    expect(levels.find((r) => r['variantId'] === milkVariant)).toMatchObject({ onHand: 36, trackBatches: true, batches: 3, expiredOnHand: 6, expiringOnHand: 10 });
    expect(levels.find((r) => r['variantId'] === dalVariant)).toMatchObject({ onHand: 15.5, trackBatches: false, batches: 1, expiredOnHand: 0, expiringOnHand: 0 });

    // ---- the expiry list: past its date or within the shop's number of days, the earliest first, with what it cost ----
    const list = (await expiry()).json;
    expect(list).toMatchObject({ today, alertDays: 30, withinDays: 30, expired: { batches: 1, value: 120, unvalued: 0 }, expiring: { batches: 1, value: 200, unvalued: 0 } });
    expect((list['rows'] as Json[]).map((r) => [r['batchNo'], r['state'], r['daysLeft'], r['onHand'], r['value']])).toEqual([
      ['M-OLD', 'expired', -3, 6, 120],
      ['M-SOON', 'expiring', 5, 10, 200],
    ]);
    expect((list['rows'] as Json[])[0]).toMatchObject({ name: 'Milk 500 ml', nameTa: 'பால் 500 மி.லி', variantId: milkVariant, expiryDate: day(-3), onHandText: '6', costPrice: 20 });
    expect(((await expiry('&withinDays=100')).json['rows'] as Json[]).map((r) => r['batchNo'])).toEqual(['M-OLD', 'M-SOON', 'M-LATE']);
    expect(((await expiry('&withinDays=0')).json['rows'] as Json[]).map((r) => r['batchNo'])).toEqual(['M-OLD']);
    expect(((await expiry('&withinDays=4')).json['rows'] as Json[]).map((r) => r['batchNo'])).toEqual(['M-OLD']);
    expect(((await expiry('&withinDays=5')).json['rows'] as Json[]).map((r) => r['batchNo'])).toEqual(['M-OLD', 'M-SOON']);
    for (const bad of ['&withinDays=-1', '&withinDays=2.5', '&withinDays=731', '&withinDays=soon']) expect(((await expiry(bad)).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['withinDays']);

    // The shop chooses how many days ahead it wants to hear: owners only, a whole number from 1 to 365.
    for (const bad of [0, 366, 2.5, '30', null]) expect((await call('PUT', '/settings/inventory.expiry_alert_days', { value: bad }, auth)).json['code']).toBe('INVALID_SETTING');
    expect((await call('PUT', '/settings/inventory.expiry_alert_days', { value: 3 }, auth)).json).toEqual({ key: 'inventory.expiry_alert_days', value: 3 });
    expect((await split(milkVariant)).batches).toEqual([['M-OLD', 6, 'expired'], ['M-SOON', 10, 'fresh'], ['M-LATE', 20, 'fresh']]);
    expect(((await expiry()).json['rows'] as Json[]).map((r) => r['batchNo'])).toEqual(['M-OLD']);
    expect((await call('PUT', '/settings/inventory.expiry_alert_days', { value: 30 }, auth)).status).toBe(200);
    expect((await call('GET', '/settings', undefined, auth)).json['inventory.expiry_alert_days']).toBe(30);

    // ---- entries by hand: an item kept by batch always says which batch ----
    expect((await adjust({ variantId: milkVariant, reason: 'wastage', quantity: 1 })).json).toMatchObject({ code: 'BATCH_REQUIRED' });
    expect((await adjust({ variantId: milkVariant, reason: 'opening', quantity: 4, batchId: 'none' })).json['code']).toBe('BATCH_REQUIRED');
    const fields = async (body: Json) => ((await adjust({ variantId: milkVariant, reason: 'opening', quantity: 1, ...body })).json['errors'] as Json[]).map((e) => e['field']);
    expect(await fields({ batchId: 'M-OLD' })).toEqual(['batchId']);
    expect(await fields({ batchId: ids['M-OLD'], batch: { batchNo: 'M-NEW' } })).toEqual(['batch']);
    expect(await fields({ batch: 'M-NEW' })).toEqual(['batch']);
    expect(await fields({ batch: { batchNo: ' ' } })).toEqual(['batch.batchNo']);
    expect(await fields({ batch: { batchNo: 'M-NEW', expiryDate: '2027-02-30' } })).toEqual(['batch.expiryDate']);
    expect(await fields({ batch: { batchNo: 'M-NEW', mfgDate: day(-2), expiryDate: day(-5) } })).toEqual(['batch.expiryDate']);
    expect(await fields({ batch: { batchNo: 'M-NEW', mfgDate: day(1) } })).toEqual(['batch.mfgDate']);
    expect(await fields({ batch: { batchNo: 'M-NEW', mrp: '30.555' } })).toEqual(['batch.mrp']);
    // A batch that is first heard of has to be coming in or being counted: nothing can be thrown away from it.
    expect(((await adjust({ variantId: milkVariant, reason: 'wastage', quantity: 1, batch: { batchNo: 'M-NEW' } })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['batch']);
    expect(((await adjust({ variantId: milkVariant, reason: 'adjustment', quantity: -1, batch: { batchNo: 'M-NEW' } })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['batch']);
    // A batch of another item, or of nobody, is not a batch of this one.
    const dalBatchId = (((await batches(dalVariant)).json['batches'] as Json[])[0] as Json)['batchId'] as string;
    expect((await adjust({ variantId: milkVariant, reason: 'wastage', quantity: 1, batchId: dalBatchId })).json['code']).toBe('BATCH_NOT_FOUND');
    expect((await adjust({ variantId: milkVariant, reason: 'wastage', quantity: 1, batchId: orgId })).json['code']).toBe('BATCH_NOT_FOUND');
    expect(await split(milkVariant)).toMatchObject({ onHand: 36, withoutBatch: 0 }); // none of the refusals wrote anything

    // Opening stock of a batch that is not known yet: the entry records the batch with its dates.
    const opened = await adjust({ variantId: milkVariant, reason: 'opening', quantity: 4, costPrice: 19, batch: { batchNo: 'M-OPEN', expiryDate: day(40), mrp: 30 } });
    expect(opened.status).toBe(201);
    expect(opened.json).toMatchObject({ delta: 4, onHand: 40, batch: { batchNo: 'M-OPEN', expiryDate: day(40), onHand: 4, onHandText: '4', negative: false } });
    // The same number with another date is refused; with the same date, or none, it is the same batch.
    expect((await adjust({ variantId: milkVariant, reason: 'opening', quantity: 1, batch: { batchNo: 'M-OPEN', expiryDate: day(41) } })).json).toMatchObject({ code: 'BATCH_MISMATCH', expiryDate: day(40) });
    expect(await split(milkVariant)).toMatchObject({ onHand: 40, withoutBatch: 0 });

    // Writing off the expired batch: one entry that names it. It leaves the shelf, the lists, and stays in the ledger.
    const writtenOff = await adjust({ variantId: milkVariant, reason: 'wastage', quantity: 6, batchId: ids['M-OLD'], note: 'Past its date' });
    expect(writtenOff.json).toMatchObject({ delta: -6, onHand: 34, negative: false, warned: false, batch: { batchNo: 'M-OLD', onHand: 0, negative: false } });
    expect((await split(milkVariant)).batches).toEqual([['M-SOON', 10, 'expiring'], ['M-OPEN', 4, 'fresh'], ['M-LATE', 20, 'fresh']]);
    expect(((await expiry()).json['rows'] as Json[]).map((r) => r['batchNo'])).toEqual(['M-SOON']);
    expect(((await batches(milkVariant, '&qty=1')).json['plan'] as Json)['expired']).toEqual([]);
    const ledger = (await call('GET', `/inventory/movements?variantId=${milkVariant}&branchId=${branchId}`, undefined, auth)).json as unknown as Json[];
    expect(ledger[0]).toMatchObject({ reason: 'wastage', qtyText: '−6', batchNo: 'M-OLD', note: 'Past its date' });
    const ofOld = (await call('GET', `/inventory/movements?variantId=${milkVariant}&batchId=${ids['M-OLD']}`, undefined, auth)).json as unknown as Json[];
    expect(ofOld.map((m) => [m['reason'], m['qtyText'], m['batchNo']])).toEqual([['wastage', '−6', 'M-OLD'], ['purchase', '+6', 'M-OLD']]);

    // A count of a batch sets that batch's figure; a count of "no batch" sets what is left over.
    expect((await adjust({ variantId: milkVariant, reason: 'count', quantity: 8, batchId: ids['M-SOON'] })).json).toMatchObject({ delta: -2, onHand: 32, batch: { batchNo: 'M-SOON', onHand: 8 } });
    expect((await adjust({ variantId: milkVariant, reason: 'count', quantity: 8, batchId: ids['M-SOON'] })).json['code']).toBe('ADJUSTMENT_ZERO');
    expect((await adjust({ variantId: milkVariant, reason: 'count', quantity: 0, batchId: 'none' })).json['code']).toBe('ADJUSTMENT_ZERO');
    expect((await adjust({ variantId: milkVariant, reason: 'count', quantity: 2, batchId: 'none' })).json).toMatchObject({ delta: 2, onHand: 34, batch: null });
    expect(await split(milkVariant)).toMatchObject({ onHand: 34, withoutBatch: 2 });
    expect((await adjust({ variantId: milkVariant, reason: 'adjustment', quantity: -2, batchId: 'none' })).json).toMatchObject({ delta: -2, onHand: 32 });
    // A batch found on the shelf that the records never had: counting it records it.
    expect((await adjust({ variantId: milkVariant, reason: 'count', quantity: 3, batch: { batchNo: 'M-FOUND', expiryDate: day(20) } })).json).toMatchObject({ delta: 3, onHand: 35, batch: { batchNo: 'M-FOUND', onHand: 3 } });
    expect(await split(milkVariant)).toEqual({ onHand: 35, withoutBatch: 0, batches: [['M-SOON', 8, 'expiring'], ['M-FOUND', 3, 'expiring'], ['M-OPEN', 4, 'fresh'], ['M-LATE', 20, 'fresh']] });

    // The split never blocks an entry: a batch may show less than nothing until it is counted. It then gives nothing.
    const over = await adjust({ variantId: milkVariant, reason: 'wastage', quantity: 25, batchId: ids['M-LATE'] });
    expect(over.json).toMatchObject({ delta: -25, onHand: 10, negative: false, warned: false, batch: { batchNo: 'M-LATE', onHand: -5, onHandText: '−5', negative: true } });
    expect(await split(milkVariant)).toEqual({ onHand: 10, withoutBatch: 0, batches: [['M-SOON', 8, 'expiring'], ['M-FOUND', 3, 'expiring'], ['M-OPEN', 4, 'fresh'], ['M-LATE', -5, 'fresh']] });
    const plan16 = (await batches(milkVariant, '&qty=16')).json['plan'] as Json;
    expect((plan16['take'] as Json[]).map((x) => [x['batchNo'], x['qty']])).toEqual([['M-SOON', 8], ['M-FOUND', 3], ['M-OPEN', 4]]);
    expect(plan16).toMatchObject({ fromWithoutBatch: 0, short: 1 });
    expect((await adjust({ variantId: milkVariant, reason: 'count', quantity: 20, batchId: ids['M-LATE'] })).json).toMatchObject({ delta: 25, onHand: 35, batch: { onHand: 20, negative: false } });

    // ---- purchases keep the batches right: a return takes from its batch, a cancelled bill takes its batch away again ----
    expect((await call('POST', `/purchases/bills/${bill.json['id']}/returns`, { lines: [{ lineId: soonLineId, qty: 3 }], reason: 'Leaking packets' }, auth)).status).toBe(201);
    expect((await split(milkVariant)).batches[0]).toEqual(['M-SOON', 5, 'expiring']);
    const second = await buy('INV-B2', [{ variantId: milkVariant, qty: 5, unitCost: 21, batchNo: 'M-X', expiryDate: day(10) }]);
    expect((await split(milkVariant)).batches.map((b) => b[0])).toEqual(['M-SOON', 'M-X', 'M-FOUND', 'M-OPEN', 'M-LATE']);
    expect((await call('POST', `/purchases/bills/${second.json['id']}/cancel`, { reason: 'Entered for the wrong shop' }, auth)).status).toBe(200);
    expect(await split(milkVariant)).toEqual({ onHand: 32, withoutBatch: 0, batches: [['M-SOON', 5, 'expiring'], ['M-FOUND', 3, 'expiring'], ['M-OPEN', 4, 'fresh'], ['M-LATE', 20, 'fresh']] });
    // Near expiry now: two batches, one of them counted in with no cost, so its value is not known and the list says so.
    expect((await expiry()).json).toMatchObject({ expired: { batches: 0, value: 0, unvalued: 0 }, expiring: { batches: 2, value: 100, unvalued: 1 } });

    // ---- an item not kept by batch: an entry without a batch is about the item as a whole, as before ----
    expect((await adjust({ variantId: dalVariant, reason: 'count', quantity: 20 })).json).toMatchObject({ delta: 4.5, onHand: 20, batch: null });
    expect((await adjust({ variantId: dalVariant, reason: 'wastage', quantity: 0.5, batchId: dalBatchId })).json).toMatchObject({ delta: -0.5, onHand: 19.5, batch: { batchNo: 'D-NODATE', onHand: 5, expiryDate: null } });
    expect(await split(dalVariant)).toEqual({ onHand: 19.5, withoutBatch: 14.5, batches: [['D-NODATE', 5, 'no_date']] });

    // ---- two entries at the same moment ----
    const curd = (await call('POST', '/catalogue/products', { name: 'Curd 200 g', name_ta: 'தயிர் 200 கி', tax_class: '5%', selling_price: 25, track_batches: 'yes' }, auth)).json;
    const curdVariant = (curd['variant'] as Json)['id'] as string;
    // The same new batch typed on two counters at once is one batch with both quantities.
    const both = await Promise.all([3, 4].map((quantity) => adjust({ variantId: curdVariant, reason: 'opening', quantity, batch: { batchNo: 'C-1', expiryDate: day(2) } })));
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect(await split(curdVariant)).toEqual({ onHand: 7, withoutBatch: 0, batches: [['C-1', 7, 'expiring']] });
    // Two people write off the same batch from the same list at the same moment: it is done once. Each says what
    // the list showed them, and the second is told the stock has changed instead of taking it down again.
    expect((await adjust({ variantId: curdVariant, reason: 'opening', quantity: 5, batch: { batchNo: 'C-2', expiryDate: day(-1) } })).status).toBe(201);
    const c2 = (((await batches(curdVariant)).json['batches'] as Json[]).find((b) => b['batchNo'] === 'C-2') as Json)['batchId'] as string;
    const seen = await Promise.all([1, 2].map(() => adjust({ variantId: curdVariant, reason: 'wastage', quantity: 5, batchId: c2, expectedOnHand: 5 })));
    expect(seen.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(seen.find((r) => r.status === 409)?.json).toMatchObject({ code: 'STOCK_CHANGED', onHand: 0, onHandText: '0' });
    expect(await split(curdVariant)).toEqual({ onHand: 7, withoutBatch: 0, batches: [['C-1', 7, 'expiring']] });
    // The figure meant is that of the part the entry names: the batch, the stock without one, or the item.
    expect((await adjust({ variantId: curdVariant, reason: 'wastage', quantity: 1, batchId: curdBatchIdOf('C-1', await batches(curdVariant)), expectedOnHand: 6 })).json).toMatchObject({ code: 'STOCK_CHANGED', onHand: 7 });
    expect((await adjust({ variantId: dalVariant, reason: 'wastage', quantity: 0.5, expectedOnHand: 19 })).json).toMatchObject({ code: 'STOCK_CHANGED', onHand: 19.5 });
    expect((await adjust({ variantId: dalVariant, reason: 'wastage', quantity: 0.5, batchId: 'none', expectedOnHand: 14.5 })).json).toMatchObject({ delta: -0.5, onHand: 19 });
    expect(((await adjust({ variantId: dalVariant, reason: 'wastage', quantity: 0.5, expectedOnHand: 'many' })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['expectedOnHand']);
    // With negative stock blocked, the same seven cannot be thrown away twice.
    expect((await call('PUT', '/settings/inventory.negative_stock', { value: 'block' }, auth)).status).toBe(200);
    const curdBatchId = (((await batches(curdVariant)).json['batches'] as Json[])[0] as Json)['batchId'] as string;
    const twice = await Promise.all([1, 2].map(() => adjust({ variantId: curdVariant, reason: 'wastage', quantity: 7, batchId: curdBatchId })));
    expect(twice.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(twice.find((r) => r.status === 409)?.json['code']).toBe('NEGATIVE_STOCK');
    expect(await split(curdVariant)).toEqual({ onHand: 0, withoutBatch: 0, batches: [] });

    // ---- who may do what; another shop sees none of it ----
    expect((await call('POST', '/users', { name: 'Devi', phone: `9${suffix}2`, role: 'staff' }, auth)).status).toBe(201);
    const staff = { authorization: `Bearer ${(await signIn(`9${suffix}2`)).token}`, 'x-org-id': orgId };
    expect((await batches(milkVariant, '&qty=2', staff)).status).toBe(200);
    expect((await expiry('', staff)).status).toBe(200);
    expect((await adjust({ variantId: milkVariant, reason: 'wastage', quantity: 1, batchId: ids['M-SOON'] }, staff)).status).toBe(403);
    expect((await call('PUT', '/settings/inventory.expiry_alert_days', { value: 10 }, staff)).status).toBe(403);
    const other = await signIn(`9${suffix}3`);
    const authOther = { authorization: `Bearer ${other.token}` };
    const next = await call('POST', '/organisations', { legalName: 'Opposite Stores', tradeName: 'Opposite Stores', gstScheme: 'unregistered' }, authOther);
    expect(next.status).toBe(201);
    const otherOrg = (next.json['organisation'] as Json)['id'] as string;
    const otherBranch = ((await call('GET', '/organisations/current', undefined, authOther)).json['branches'] as Json[])[0]['id'] as string;
    expect((await call('GET', `/inventory/batches?variantId=${milkVariant}`, undefined, authOther)).json['code']).toBe('PRODUCT_NOT_FOUND');
    expect((await call('GET', '/inventory/expiry', undefined, authOther)).json).toMatchObject({ rows: [], expiring: { batches: 0 } });
    const theirs = (await call('POST', '/catalogue/products', { name: 'Their Milk', tax_class: 'NIL', selling_price: 30 }, authOther)).json;
    const theirVariant = (theirs['variant'] as Json)['id'] as string;
    // Naming our batch on their item finds nothing: not through the API, and not in the database either.
    expect((await call('POST', '/inventory/adjustments', { branchId: otherBranch, variantId: theirVariant, reason: 'wastage', quantity: 1, batchId: ids['M-SOON'] }, authOther)).json['code']).toBe('BATCH_NOT_FOUND');

    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      const inOrg = <T>(run: Parameters<typeof withTenant<T>>[2]) => withTenant(handle.db, { orgId }, run);
      // A batch's figure is the sum of the ledger rows that name it; an item's figure is the sum of all its rows.
      const batchDrift = await inOrg((tx) =>
        tx.execute(sql`SELECT batch_id FROM (SELECT location_id, batch_id, sum(qty_delta) AS total FROM inventory.stock_movement WHERE batch_id IS NOT NULL GROUP BY 1, 2) m FULL JOIN inventory.batch_stock b USING (location_id, batch_id) WHERE m.total IS DISTINCT FROM b.qty_on_hand`),
      );
      expect(batchDrift.rows).toEqual([]);
      const itemDrift = await inOrg((tx) =>
        tx.execute(sql`SELECT variant_id FROM inventory.stock_snapshot s FULL JOIN (SELECT location_id, variant_id, sum(qty_delta) AS total FROM inventory.stock_movement GROUP BY 1, 2) m USING (location_id, variant_id) WHERE coalesce(m.total, 0) IS DISTINCT FROM s.qty_on_hand`),
      );
      expect(itemDrift.rows).toEqual([]);
      const figures = await inOrg((tx) => tx.execute(sql`SELECT count(*)::int AS rows, sum(qty_on_hand)::float AS total FROM inventory.batch_stock`));
      expect(figures.rows[0]).toEqual({ rows: 9, total: 37 }); // milk 32 in six batches (two of them at zero), dal 5 in one, curd at zero in two

      // The application can raise and lower a figure, never remove one.
      await expect(inOrg((tx) => tx.execute(sql`DELETE FROM inventory.batch_stock WHERE variant_id = ${milkVariant}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`DELETE FROM inventory.batch WHERE variant_id = ${milkVariant}`))).rejects.toThrow();
      // The database itself refuses a row that puts a batch on another item, or on another shop's item (migration 0010).
      const wrongItem = inOrg((tx) =>
        tx.execute(sql`INSERT INTO inventory.stock_movement (org_id, branch_id, location_id, variant_id, batch_id, qty_delta, unit_id, reason)
          SELECT org_id, branch_id, location_id, ${dalVariant}, ${ids['M-SOON']}, 1, unit_id, 'adjustment' FROM inventory.stock_movement WHERE variant_id = ${dalVariant} LIMIT 1`),
      );
      await expect(wrongItem).rejects.toThrow();
      const wrongShop = withTenant(handle.db, { orgId: otherOrg }, async (tx) => {
        const [loc] = (await tx.execute(sql`INSERT INTO inventory.location (org_id, branch_id, name, is_default) VALUES (${otherOrg}, ${otherBranch}, 'Test shelf', false) RETURNING id`)).rows;
        await tx.execute(sql`INSERT INTO inventory.batch_stock (org_id, location_id, variant_id, batch_id, qty_on_hand) VALUES (${otherOrg}, ${loc['id']}, ${theirVariant}, ${ids['M-SOON']}, 1)`);
      });
      await expect(wrongShop).rejects.toThrow();
      // Row-level security: inside the other shop, none of these figures exist.
      const seen = await withTenant(handle.db, { orgId: otherOrg }, (tx) => tx.execute(sql`SELECT count(*)::int AS n FROM inventory.batch_stock`));
      expect(seen.rows[0]['n']).toBe(0);
      const keys = (await inOrg((tx) => tx.select({ entity: auditLog.entity, action: auditLog.action, after: auditLog.after }).from(auditLog).where(eq(auditLog.orgId, orgId)))).filter((r) => r.entity === 'stock' && r.action === 'adjust');
      expect(keys.some((r) => (r.after as Json)['batchNo'] === 'M-OLD' && (r.after as Json)['movementReason'] === 'wastage')).toBe(true);
    } finally {
      await handle.close();
    }
  }, 90_000);

  it('counts stock in a session: what was found against what the records said at that moment, posted once as differences that point at the count (AC-INV-007, ADR-018)', async () => {
    const owner = await signIn(`9${suffix}4`);
    const auth = { authorization: `Bearer ${owner.token}` };
    const created = await call('POST', '/organisations', { legalName: 'Senthil Stores', tradeName: 'Senthil Stores', gstScheme: 'unregistered', ownerName: 'Senthil' }, auth);
    expect(created.status).toBe(201);
    const orgId = (created.json['organisation'] as Json)['id'] as string;
    const branchId = ((await call('GET', '/organisations/current', undefined, auth)).json['branches'] as Json[])[0]['id'] as string;
    const today = todayInIndia();
    const make = async (body: Json) => {
      const made = await call('POST', '/catalogue/products', body, auth);
      expect(made.status).toBe(201);
      return (made.json['variant'] as Json)['id'] as string;
    };
    const rice = await make({ name: 'Ponni Rice', name_ta: 'பொன்னி அரிசி', unit: 'kg', tax_class: '5%', selling_price: 62.5, cost_price: 50, is_loose: true, category: 'Grocery' });
    const sugar = await make({ name: 'Sugar', name_ta: 'சர்க்கரை', unit: 'kg', tax_class: '5%', selling_price: 44, cost_price: 40, is_loose: true, category: 'Grocery' });
    const soap = await make({ name: 'Bath Soap 100 g', tax_class: '18%', selling_price: 30, category: 'Household' });
    const milk = await make({ name: 'Milk 500 ml', tax_class: 'NIL', selling_price: 30, cost_price: 20, category: 'Dairy', track_batches: true });
    const grocery = (((await call('GET', '/catalogue/categories', undefined, auth)).json as unknown as Json[]).find((c) => c['name'] === 'Grocery') as Json)['id'] as string;
    const adjust = (body: Json, headers = auth) => call('POST', '/inventory/adjustments', { branchId, ...body }, headers);
    for (const [variantId, quantity] of [[rice, 25], [sugar, 10], [soap, 12]] as const) expect((await adjust({ variantId, reason: 'opening', quantity })).status).toBe(201);
    expect((await adjust({ variantId: milk, reason: 'opening', quantity: 6, batch: { batchNo: 'M1', expiryDate: addDays(today, 5) } })).status).toBe(201);
    expect((await adjust({ variantId: milk, reason: 'opening', quantity: 10, batch: { batchNo: 'M2', expiryDate: addDays(today, 40) } })).status).toBe(201);
    const onHand = async (variantId: string) => ((await call('GET', `/inventory/levels?branchId=${branchId}`, undefined, auth)).json as unknown as Json[]).find((r) => r['variantId'] === variantId)?.['onHand'];
    const ledger = async (variantId: string) => (await call('GET', `/inventory/movements?variantId=${variantId}&branchId=${branchId}`, undefined, auth)).json as unknown as Json[];

    // People: one who counts, one who answers for the books, and the owner who posts.
    expect((await call('POST', '/users', { name: 'Devi', phone: `9${suffix}6`, role: 'staff' }, auth)).status).toBe(201);
    expect((await call('POST', '/users', { name: 'Raman', phone: `9${suffix}7`, role: 'accountant' }, auth)).status).toBe(201);
    const staff = { authorization: `Bearer ${(await signIn(`9${suffix}6`)).token}`, 'x-org-id': orgId };
    const accountant = { authorization: `Bearer ${(await signIn(`9${suffix}7`)).token}`, 'x-org-id': orgId };

    const start = (body: Json, headers = auth) => call('POST', '/inventory/counts', { branchId, ...body }, headers);
    const sheet = (id: string, extra = '', headers = auth) => call('GET', `/inventory/counts/${id}${extra}`, undefined, headers);
    const write = (id: string, body: Json, headers = auth) => call('PUT', `/inventory/counts/${id}/lines`, body, headers);
    const part = (item: Json, key = 'item') => (item['parts'] as Json[]).find((p) => (p['batchNo'] ?? p['part']) === key) as Json;
    const itemOf = async (id: string, variantId: string, headers = auth) => (((await sheet(id, '', headers)).json['items'] as Json[]).find((i) => i['variantId'] === variantId) as Json);

    // ---- starting a count: who may, what of, and one at a time ----
    expect((await start({}, staff)).status).toBe(403);
    expect(((await call('POST', '/inventory/counts', { branchId: 'here' }, auth)).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['branchId']);
    expect(((await start({ categoryId: 'grocery' })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['categoryId']);
    expect(((await start({ name: 'x'.repeat(81) })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['name']);
    expect((await start({ categoryId: orgId })).json['code']).toBe('CATEGORY_NOT_FOUND');
    const first = await start({ name: 'Grocery shelf', categoryId: grocery });
    expect(first.status).toBe(201);
    const c1 = first.json['id'] as string;
    expect(first.json).toMatchObject({ countNo: 1, name: 'Grocery shelf', status: 'open', category: { id: grocery, name: 'Grocery' }, counted: 0, differences: 0, closedAt: null, progress: { items: 2, itemsCounted: 0 }, can: { enter: true, review: true, post: true }, more: false });
    // The sheet asks for every item the count covers, in name order, each as a whole.
    expect((first.json['items'] as Json[]).map((i) => [i['name'], (i['parts'] as Json[]).map((p) => [p['part'], p['lineId'], p['countedQty'], p['bookQty']])])).toEqual([
      ['Ponni Rice', [['item', null, null, null]]],
      ['Sugar', [['item', null, null, null]]],
    ]);
    expect((await start({})).json).toMatchObject({ code: 'COUNT_OPEN', countId: c1, countNo: 1 });
    expect(((await call('GET', `/inventory/counts?branchId=${branchId}`, undefined, auth)).json as unknown as Json[]).map((c) => [c['countNo'], c['status'], c['counted']])).toEqual([[1, 'open', 0]]);

    // ---- writing down what is on the shelf: the person counting is not shown what the records say ----
    expect((await sheet(c1, '', staff)).json).toMatchObject({ can: { enter: true, review: false, post: false }, summary: null, differences: null });
    const counted = await write(c1, { variantId: rice, countedQty: 24.5 }, staff);
    expect(counted.status).toBe(200);
    expect(part(counted.json)).toMatchObject({ part: 'item', countedQty: 24.5, countedText: '24.5', countedBy: 'Devi', bookQty: null, difference: null, movedSince: null, outdated: null });
    const riceLine = part(counted.json)['lineId'] as string;
    // The reviewer sees both figures and what posting would write.
    expect(part(await itemOf(c1, rice))).toMatchObject({ lineId: riceLine, countedQty: 24.5, bookQty: 25, bookText: '25', difference: -0.5, differenceText: '−0.5', movedSince: 0, outdated: false });
    expect((await sheet(c1)).json).toMatchObject({ counted: 1, differences: 1, progress: { items: 2, itemsCounted: 1 }, summary: { counted: 1, differences: 1, more: 0, less: 1, valueMore: 0, valueLess: 25, unvalued: 0 } });
    // The accountant reads the differences and writes nothing.
    expect((await sheet(c1, '', accountant)).json).toMatchObject({ can: { enter: false, review: true, post: false }, differences: 1 });
    expect((await write(c1, { variantId: sugar, countedQty: 10 }, accountant)).status).toBe(403);

    // What cannot be written down.
    const refused = async (body: Json) => (await write(c1, body)).json;
    expect(((await refused({ variantId: rice })) ['errors'] as Json[]).map((e) => e['field'])).toEqual(['countedQty']);
    expect(((await refused({ variantId: rice, countedQty: -1 }))['errors'] as Json[]).map((e) => e['field'])).toEqual(['countedQty']);
    expect(((await refused({ variantId: 'rice', countedQty: 1 }))['errors'] as Json[]).map((e) => e['field'])).toEqual(['variantId']);
    expect(await refused({ variantId: rice, countedQty: 1.2345 })).toMatchObject({ code: 'COUNT_DECIMALS', decimals: 3 });
    expect((await refused({ variantId: soap, countedQty: 12 }))['code']).toBe('NOT_IN_COUNT'); // another category
    expect((await refused({ variantId: orgId, countedQty: 1 }))['code']).toBe('PRODUCT_NOT_FOUND');
    expect((await refused({ variantId: rice, countedQty: 1, batchId: 'none' }))['code']).toBe('COUNT_WHOLE_ITEM'); // not kept by batch: counted as a whole
    expect(part(await itemOf(c1, rice))).toMatchObject({ countedQty: 24.5 }); // none of the refusals changed the line

    // ---- the shop goes on while the count is open ----
    // Goods really arrive after the rice was counted: the count stays right, and the reviewer is told how much has moved.
    const supplier = await call('POST', '/purchases/suppliers', { name: 'Local Mill' }, auth);
    const bill = await call('POST', '/purchases/bills', { branchId, supplierId: supplier.json['id'], supplierInvoiceNo: 'LM-1', billDate: today, lines: [{ variantId: rice, qty: 10, unitCost: 50 }] }, auth);
    expect(bill.status).toBe(201);
    expect(part(await itemOf(c1, rice))).toMatchObject({ bookQty: 25, difference: -0.5, movedSince: 10, outdated: false });
    // Counting a part again replaces what was written: the same line, the figure of this moment.
    const again = await write(c1, { variantId: rice, countedQty: 34 }, staff);
    expect(part(again.json)['lineId']).toBe(riceLine);
    expect(part(await itemOf(c1, rice))).toMatchObject({ countedQty: 34, bookQty: 35, difference: -1, movedSince: 0, countedBy: 'Devi' });
    // A figure put right by hand after it was counted makes that count out of date: posting would correct it twice.
    expect((await write(c1, { variantId: sugar, countedQty: 9 }, staff)).status).toBe(200);
    expect((await adjust({ variantId: sugar, reason: 'wastage', quantity: 1, note: 'Torn bag' })).status).toBe(201);
    expect(part(await itemOf(c1, sugar))).toMatchObject({ countedQty: 9, bookQty: 10, difference: -1, movedSince: -1, outdated: true });
    const stale = await call('POST', `/inventory/counts/${c1}/post`, undefined, auth);
    expect(stale.status).toBe(409);
    expect(stale.json['code']).toBe('COUNT_OUTDATED');
    expect((stale.json['lines'] as Json[]).map((l) => [l['name'], l['nameTa'], l['part']])).toEqual([['Sugar', 'சர்க்கரை', 'item']]);
    expect(await onHand(rice)).toBe(35); // nothing was posted, not even the rice
    // A line can be taken back, and written again.
    const sugarLine = part(await itemOf(c1, sugar))['lineId'] as string;
    const taken = await call('DELETE', `/inventory/counts/${c1}/lines/${sugarLine}`, undefined, staff);
    expect(taken.status).toBe(200);
    expect(part(taken.json)).toMatchObject({ lineId: null, countedQty: null });
    expect((await sheet(c1)).json).toMatchObject({ counted: 1, progress: { items: 2, itemsCounted: 1 } });
    expect((await call('DELETE', `/inventory/counts/${c1}/lines/${sugarLine}`, undefined, staff)).json['code']).toBe('COUNT_LINE_NOT_FOUND');
    expect((await write(c1, { variantId: sugar, countedQty: 8.5 }, staff)).status).toBe(200);
    expect(part(await itemOf(c1, sugar))).toMatchObject({ bookQty: 9, difference: -0.5, outdated: false });

    // ---- posting: once, by someone who answers for stock, every difference a ledger row that points at its line ----
    expect((await call('POST', `/inventory/counts/${c1}/post`, undefined, staff)).status).toBe(403);
    expect((await call('POST', `/inventory/counts/${c1}/post`, undefined, accountant)).status).toBe(403);
    expect((await call('POST', `/inventory/counts/${c1}/cancel`, { reason: 'Not mine to cancel' }, staff)).status).toBe(403);
    const posted = await call('POST', `/inventory/counts/${c1}/post`, undefined, auth);
    expect(posted.status).toBe(200);
    expect(posted.json).toMatchObject({ status: 'posted', closedBy: 'Senthil', closeReason: null, counted: 2, differences: 2, can: { enter: false, review: true, post: false }, summary: { less: 2, valueLess: 70 } });
    expect(posted.json['closedAt']).toBeTruthy();
    expect(await onHand(rice)).toBe(34);
    expect(await onHand(sugar)).toBe(8.5);
    expect((await ledger(rice))[0]).toMatchObject({ reason: 'count', qtyText: '−1', refType: 'stock_count_line', countNo: 1, batchNo: null, by: 'Senthil' });
    expect((await ledger(sugar)).map((m) => [m['reason'], m['qtyText'], m['countNo']])).toEqual([['count', '−0.5', 1], ['wastage', '−1', null], ['opening', '+10', null]]);
    // A posted count shows what was written down, and nothing more can be written on it.
    expect(((await sheet(c1)).json['items'] as Json[]).map((i) => [i['name'], part(i)['difference']])).toEqual([['Ponni Rice', -1], ['Sugar', -0.5]]);
    expect((await write(c1, { variantId: rice, countedQty: 30 })).json).toMatchObject({ code: 'COUNT_CLOSED', status: 'posted' });
    expect((await call('DELETE', `/inventory/counts/${c1}/lines/${riceLine}`, undefined, auth)).json['code']).toBe('COUNT_CLOSED');
    expect((await call('POST', `/inventory/counts/${c1}/post`, undefined, auth)).json['code']).toBe('COUNT_CLOSED');
    expect((await call('POST', `/inventory/counts/${c1}/cancel`, { reason: 'Too late' }, auth)).json['code']).toBe('COUNT_CLOSED');
    expect(await onHand(rice)).toBe(34);

    // ---- a count of everything, with an item kept by batch ----
    const second = await start({});
    expect(second.json).toMatchObject({ countNo: 2, name: null, category: null, progress: { items: 4, itemsCounted: 0 } });
    const c2 = second.json['id'] as string;
    // Kept by batch: counted batch by batch, first-expiring first; with no stock outside its batches, that is all there is to count.
    const milkItem = await itemOf(c2, milk);
    expect(milkItem['trackBatches']).toBe(true);
    expect((milkItem['parts'] as Json[]).map((p) => [p['part'], p['batchNo'], p['expiryDate']])).toEqual([['batch', 'M1', addDays(today, 5)], ['batch', 'M2', addDays(today, 40)]]);
    const m1 = part(milkItem, 'M1')['batchId'] as string;
    expect((await write(c2, { variantId: milk, countedQty: 16 })).json['code']).toBe('BATCH_REQUIRED');
    expect((await write(c2, { variantId: milk, countedQty: 1, batchId: orgId })).json['code']).toBe('BATCH_NOT_FOUND');
    expect(((await write(c2, { variantId: milk, countedQty: 1, batchId: m1, batch: { batchNo: 'M9' } })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['batch']);
    expect(((await write(c2, { variantId: milk, countedQty: 1, batch: { batchNo: '', expiryDate: 'soon' } })).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['batch.batchNo', 'batch.expiryDate']);
    expect((await write(c2, { variantId: milk, countedQty: 1.5, batchId: m1 })).json).toMatchObject({ code: 'COUNT_DECIMALS', decimals: 0 });
    expect((await write(c2, { variantId: milk, countedQty: 5, batchId: m1 }, staff)).status).toBe(200);
    // A batch found on the shelf that the records never had is written down with its number and date.
    const found = await write(c2, { variantId: milk, countedQty: 2, batch: { batchNo: 'M3', expiryDate: addDays(today, 20) } }, staff);
    expect((found.json['parts'] as Json[]).map((p) => [p['batchNo'], p['countedQty']])).toEqual([['M1', 5], ['M3', 2], ['M2', null]]);
    // The stock without a batch can be counted too: here there is none, and that is what is written.
    expect((await write(c2, { variantId: milk, countedQty: 0, batchId: 'none' }, staff)).status).toBe(200);
    expect(((await itemOf(c2, milk))['parts'] as Json[]).map((p) => [p['part'], p['batchNo'], p['countedQty'], p['bookQty'], p['difference']])).toEqual([
      ['batch', 'M1', 5, 6, -1],
      ['batch', 'M3', 2, 0, 2],
      ['batch', 'M2', null, null, null],
      ['none', null, 0, 0, 0],
    ]);
    // One soap short. Six more arrive before the count is posted: what is posted is the one that was missing,
    // not "eleven", so the six that came in afterwards are still there.
    expect((await write(c2, { variantId: soap, countedQty: 11 }, staff)).status).toBe(200);
    expect((await call('POST', '/purchases/bills', { branchId, supplierId: supplier.json['id'], supplierInvoiceNo: 'LM-2', billDate: today, lines: [{ variantId: soap, qty: 6, unitCost: 20 }] }, auth)).status).toBe(201);
    expect(part(await itemOf(c2, soap))).toMatchObject({ countedQty: 11, bookQty: 12, difference: -1, movedSince: 6, outdated: false });
    // Finding one's way on a long sheet.
    const names = async (extra: string) => ((await sheet(c2, extra)).json['items'] as Json[]).map((i) => i['name']);
    expect(await names('?q=milk')).toEqual(['Milk 500 ml']);
    expect(await names('?q=அரிசி')).toEqual(['Ponni Rice']);
    expect(await names('?show=counted')).toEqual(['Bath Soap 100 g', 'Milk 500 ml']);
    expect(await names('?show=uncounted')).toEqual(['Ponni Rice', 'Sugar']);
    expect(await names('?show=differences')).toEqual(['Bath Soap 100 g', 'Milk 500 ml']);
    expect(((await sheet(c2, '?show=differences', staff)).json['items'] as Json[]).length).toBe(4); // who may not review is not told which differ
    expect((await sheet(c2, '?limit=1')).json).toMatchObject({ more: true, progress: { items: 4, itemsCounted: 2 } });

    // A shop that blocks negative stock cannot post a count that the goods gone since would take below zero.
    expect((await call('PUT', '/settings/inventory.negative_stock', { value: 'block' }, auth)).status).toBe(200);
    expect((await write(c2, { variantId: rice, countedQty: 2 }, staff)).status).toBe(200); // 32 short, says the count
    const billLine = ((bill.json['lines'] as Json[])[0] as Json)['id'] as string;
    expect((await call('POST', `/purchases/bills/${bill.json['id']}/returns`, { lines: [{ lineId: billLine, qty: 10 }] }, auth)).status).toBe(201); // ten really go back
    expect(part(await itemOf(c2, rice))).toMatchObject({ bookQty: 34, difference: -32, movedSince: -10, outdated: false }); // goods that left do not make it out of date
    const below = await call('POST', `/inventory/counts/${c2}/post`, undefined, auth);
    expect(below.json).toMatchObject({ code: 'NEGATIVE_STOCK' });
    expect(below.json['items']).toEqual([{ variantId: rice, name: 'Ponni Rice', nameTa: 'பொன்னி அரிசி', onHand: 24, after: -8 }]);
    expect(await onHand(milk)).toBe(16); // all of it or none of it
    expect((await write(c2, { variantId: rice, countedQty: 24 }, staff)).status).toBe(200);

    // Two people press "post" at the same moment: it is posted once.
    const both = await Promise.all([1, 2].map(() => call('POST', `/inventory/counts/${c2}/post`, undefined, auth)));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)?.json['code']).toBe('COUNT_CLOSED');
    expect(await onHand(milk)).toBe(17);
    expect(await onHand(rice)).toBe(24);
    expect(await onHand(soap)).toBe(17); // twelve, less the one missing, plus the six that came after the count
    // The ledger has a row for each difference, on its batch, and none where the count agreed with the records.
    expect((await ledger(milk)).map((m) => [m['reason'], m['qtyText'], m['batchNo'], m['countNo']])).toEqual([
      ['count', '+2', 'M3', 2],
      ['count', '−1', 'M1', 2],
      ['opening', '+10', 'M2', null],
      ['opening', '+6', 'M1', null],
    ]);
    expect((await ledger(soap)).map((m) => [m['reason'], m['qtyText'], m['countNo']])).toEqual([['count', '−1', 2], ['purchase', '+6', null], ['opening', '+12', null]]);
    expect((await ledger(rice)).filter((m) => m['countNo'] === 2)).toEqual([]);
    const byBatch = (await call('GET', `/inventory/batches?variantId=${milk}&branchId=${branchId}`, undefined, auth)).json;
    expect((byBatch['batches'] as Json[]).map((b) => [b['batchNo'], b['onHand']])).toEqual([['M1', 5], ['M3', 2], ['M2', 10]]);
    expect(byBatch['withoutBatch']).toBe(0);

    // ---- giving a count up: nothing is posted, and it stays on record with the reason ----
    const third = await start({ name: 'Half done' });
    const c3 = third.json['id'] as string;
    expect((await write(c3, { variantId: soap, countedQty: 3 }, staff)).status).toBe(200);
    expect(((await call('POST', `/inventory/counts/${c3}/cancel`, { reason: 'x' }, auth)).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['reason']);
    const cancelled = await call('POST', `/inventory/counts/${c3}/cancel`, { reason: 'Shop was too busy' }, auth);
    expect(cancelled.json).toMatchObject({ status: 'cancelled', closeReason: 'Shop was too busy', countNo: 3, can: { enter: false, post: false } });
    expect(await onHand(soap)).toBe(17);
    expect((await write(c3, { variantId: soap, countedQty: 4 })).json['code']).toBe('COUNT_CLOSED');
    expect(((await call('GET', '/inventory/counts', undefined, auth)).json as unknown as Json[]).map((c) => [c['countNo'], c['status'], c['counted'], c['differences']])).toEqual([[3, 'cancelled', 1, 1], [2, 'posted', 5, 3], [1, 'posted', 2, 2]]);
    expect(((await call('GET', '/inventory/counts', undefined, staff)).json as unknown as Json[]).map((c) => c['differences'])).toEqual([null, null, null]);
    expect((await start({})).json['countNo']).toBe(4); // a cancelled count keeps its number

    // ---- another shop sees none of it; the database keeps a closed count closed; every step is in the audit log ----
    const other = await signIn(`9${suffix}8`);
    const authOther = { authorization: `Bearer ${other.token}` };
    expect((await call('POST', '/organisations', { legalName: 'Corner Stores', tradeName: 'Corner Stores', gstScheme: 'unregistered' }, authOther)).status).toBe(201);
    expect((await sheet(c2, '', authOther)).json['code']).toBe('COUNT_NOT_FOUND');
    expect((await write(c2, { variantId: rice, countedQty: 1 }, authOther)).json['code']).toBe('COUNT_NOT_FOUND');
    expect((await call('POST', `/inventory/counts/${c2}/post`, undefined, authOther)).json['code']).toBe('COUNT_NOT_FOUND');
    expect(((await call('GET', '/inventory/counts', undefined, authOther)).json as unknown as Json[]).length).toBe(0);
    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      const inOrg = <T>(run: Parameters<typeof withTenant<T>>[2]) => withTenant(handle.db, { orgId }, run);
      await expect(inOrg((tx) => tx.execute(sql`UPDATE inventory.stock_count SET name = 'Changed afterwards' WHERE id = ${c1}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE inventory.stock_count SET status = 'open', closed_at = NULL, closed_by = NULL WHERE id = ${c3}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`DELETE FROM inventory.stock_count WHERE id = ${c3}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE inventory.stock_count_line SET counted_qty = 30 WHERE id = ${riceLine}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`DELETE FROM inventory.stock_count_line WHERE id = ${riceLine}`))).rejects.toThrow();
      await expect(
        inOrg((tx) => tx.execute(sql`INSERT INTO inventory.stock_count_line (org_id, count_id, variant_id, part, unit_id, counted_qty, book_qty) SELECT org_id, count_id, ${soap}, 'item', unit_id, 1, 1 FROM inventory.stock_count_line WHERE id = ${riceLine}`)),
      ).rejects.toThrow();
      // While a count is open, what it covers cannot be changed either.
      const openNow = (await inOrg((tx) => tx.execute(sql`SELECT id FROM inventory.stock_count WHERE status = 'open'`))).rows[0]['id'] as string;
      await expect(inOrg((tx) => tx.execute(sql`UPDATE inventory.stock_count SET category_id = ${grocery} WHERE id = ${openNow}`))).rejects.toThrow();
      const keys = (await inOrg((tx) => tx.select({ entity: auditLog.entity, action: auditLog.action }).from(auditLog).where(eq(auditLog.orgId, orgId)))).map((r) => `${r.entity}:${r.action}`);
      for (const key of ['stock_count:start', 'stock_count:post', 'stock_count:cancel']) expect(keys).toContain(key);
      // After two counts, a purchase, a return and entries by hand: the ledger and both figures agree, item by item and batch by batch.
      const itemDrift = await inOrg((tx) =>
        tx.execute(sql`SELECT variant_id FROM inventory.stock_snapshot s FULL JOIN (SELECT location_id, variant_id, sum(qty_delta) AS total FROM inventory.stock_movement GROUP BY 1, 2) m USING (location_id, variant_id) WHERE coalesce(m.total, 0) IS DISTINCT FROM s.qty_on_hand`),
      );
      expect(itemDrift.rows).toEqual([]);
      const batchDrift = await inOrg((tx) =>
        tx.execute(sql`SELECT batch_id FROM (SELECT location_id, batch_id, sum(qty_delta) AS total FROM inventory.stock_movement WHERE batch_id IS NOT NULL GROUP BY 1, 2) m FULL JOIN inventory.batch_stock b USING (location_id, batch_id) WHERE m.total IS DISTINCT FROM b.qty_on_hand`),
      );
      expect(batchDrift.rows).toEqual([]);
      // Every row a count wrote points at a line of that count (AC-INV-007).
      const orphans = await inOrg((tx) =>
        tx.execute(sql`SELECT m.id FROM inventory.stock_movement m LEFT JOIN inventory.stock_count_line l ON l.id = m.ref_id WHERE m.ref_type = 'stock_count_line' AND (l.id IS NULL OR m.qty_delta <> l.counted_qty - l.book_qty)`),
      );
      expect(orphans.rows).toEqual([]);
    } finally {
      await handle.close();
    }
  }, 90_000);

  it('runs a shop with several branches: added within the plan, numbered apart, worked at only by those who work there, and closed only when nothing is left there (AC-ADMIN-002, ADR-019)', async () => {
    const owner = await signIn(`8${suffix}1`);
    const auth = { authorization: `Bearer ${owner.token}` };
    const created = await call('POST', '/organisations', { legalName: 'Murugan Stores', tradeName: 'Murugan Stores', gstScheme: 'unregistered', ownerName: 'Murugan' }, auth);
    expect(created.status).toBe(201);
    const orgId = (created.json['organisation'] as Json)['id'] as string;
    type Headers = Record<string, string>;
    const rows = (json: unknown) => json as Json[];
    const branchesOf = async (headers: Headers = auth) => (await call('GET', '/branches', undefined, headers)).json;
    const names = (view: Json) => (view['branches'] as Json[]).map((b) => [b['name'], b['status']]);
    const fields = (r: { json: Json }) => ((r.json['errors'] as Json[] | undefined) ?? []).map((e) => [e['field'], e['code']]);
    const refused = async (r: Promise<{ status: number; json: Json }>) => {
      const answer = await r;
      return [answer.status, answer.json['code']];
    };
    const NOT_HERE = [403, 'BRANCH_NOT_ALLOWED'];
    const CLOSED = [409, 'BRANCH_CLOSED'];
    const add = (body: Json, headers: Headers = auth) => call('POST', '/branches', body, headers);
    const today = todayInIndia();

    // ---- a shop starts with the one branch made at sign-up ----
    const atStart = await branchesOf();
    expect(atStart['branches']).toMatchObject([{ code: 'MAIN', name: 'Murugan Stores', invoicePrefix: 'MUR', stateCode: '33', status: 'open', closedAt: null, counters: 0, first: true, fssaiNumber: null, address: {} }]);
    expect([atStart['limit'], atStart['can']]).toEqual([{ allowed: 3, open: 1 }, { manage: true, edit: true }]);
    const main = (atStart['branches'] as Json[])[0]['id'] as string;

    // ---- what a new branch needs, and what it may not be ----
    expect(fields(await add({}))).toEqual([['name', undefined]]);
    // An FSSAI number has fourteen digits: thirteen and fifteen are refused (AC-ADMIN-002).
    for (const fssaiNumber of ['1234567890123', '123456789012345']) expect(fields(await add({ name: 'Anna Nagar', fssaiNumber }))).toEqual([['fssaiNumber', 'FSSAI_FORMAT']]);
    expect(fields(await add({ name: 'Anna Nagar', invoicePrefix: 'ANNA' }))).toEqual([['invoicePrefix', 'PREFIX_FORMAT']]);
    expect(fields(await add({ name: 'Anna Nagar', address: { pincode: '6000' } }))).toEqual([['address.pincode', 'PINCODE_FORMAT']]);
    // One GST registration is for one State: a place elsewhere is another business.
    const elsewhere = await add({ name: 'Bengaluru', stateCode: '29' });
    expect([elsewhere.status, fields(elsewhere)]).toEqual([400, [['stateCode', 'OTHER_STATE']]]);
    // The letters that start its bill numbers: not another branch's, nor the beginning of them.
    for (const invoicePrefix of ['MUR', 'mu']) {
      const taken = await add({ name: 'Anna Nagar', invoicePrefix });
      expect([taken.status, taken.json['code'], fields(taken)]).toEqual([409, 'PREFIX_TAKEN', [['invoicePrefix', 'PREFIX_TAKEN']]]);
    }
    expect(names(await branchesOf())).toEqual([['Murugan Stores', 'open']]);

    // ---- the second branch: in the shop's State, its prefix proposed from its name ----
    const second = await add({ name: 'Anna Nagar', nameTa: 'அண்ணா நகர்', fssaiNumber: '1234 5678 9012 34', address: { line1: '12 Second Avenue', city: 'Chennai', pincode: '600040' }, stateCode: '33' });
    expect(second.status).toBe(201);
    expect(second.json).toMatchObject({ code: 'ANN', name: 'Anna Nagar', nameTa: 'அண்ணா நகர்', invoicePrefix: 'ANN', stateCode: '33', fssaiNumber: '12345678901234', address: { line1: '12 Second Avenue', city: 'Chennai', pincode: '600040' }, status: 'open', closedAt: null, counters: 0, first: false });
    const anna = second.json['id'] as string;
    const third = await add({ name: 'KK Nagar', invoicePrefix: 'kk' });
    expect([third.status, third.json['invoicePrefix'], third.json['code']]).toEqual([201, 'KK', 'KK']);
    const kk = third.json['id'] as string;
    // The demo allows three branches.
    const fourth = await add({ name: 'Tambaram' });
    expect([fourth.status, fourth.json['code'], fourth.json['limit']]).toEqual([409, 'PLAN_LIMIT', 3]);
    const three = await branchesOf();
    expect([names(three), three['limit']]).toEqual([[['Murugan Stores', 'open'], ['Anna Nagar', 'open'], ['KK Nagar', 'open']], { allowed: 3, open: 3 }]);
    expect(rows((await call('GET', '/organisations/current', undefined, auth)).json['branches']).map((b) => b['name'])).toEqual(['Murugan Stores', 'Anna Nagar', 'KK Nagar']);

    // ---- stock is kept branch by branch ----
    const make = async (body: Json) => {
      const made = await call('POST', '/catalogue/products', body, auth);
      expect(made.status).toBe(201);
      return (made.json['variant'] as Json)['id'] as string;
    };
    const rice = await make({ name: 'Ponni Rice', name_ta: 'பொன்னி அரிசி', unit: 'kg', tax_class: '5%', selling_price: 62.5, cost_price: 50, is_loose: true });
    const milk = await make({ name: 'Milk 500 ml', tax_class: 'NIL', selling_price: 30, cost_price: 20, track_batches: true });
    const adjust = (body: Json, headers: Headers = auth) => call('POST', '/inventory/adjustments', body, headers);
    expect((await adjust({ branchId: main, variantId: rice, reason: 'opening', quantity: 20 })).status).toBe(201);
    expect((await adjust({ branchId: anna, variantId: rice, reason: 'opening', quantity: 5 })).status).toBe(201);
    expect((await adjust({ branchId: anna, variantId: milk, reason: 'opening', quantity: 6, batch: { batchNo: 'M1', expiryDate: addDays(today, 3) } })).status).toBe(201);
    const onHand = async (variantId: string, query: string, headers: Headers = auth) => rows((await call('GET', `/inventory/levels${query}`, undefined, headers)).json).find((r) => r['variantId'] === variantId)?.['onHand'];
    const expiring = async (query: string, headers: Headers = auth) => rows((await call('GET', `/inventory/expiry${query}`, undefined, headers)).json['rows']).map((r) => r['batchNo']);
    expect([await onHand(rice, `?branchId=${main}`), await onHand(rice, `?branchId=${anna}`), await onHand(rice, `?branchId=${kk}`), await onHand(rice, '')]).toEqual([20, 5, 0, 25]);
    expect([await expiring(`?branchId=${main}`), await expiring(`?branchId=${anna}`), await expiring('')]).toEqual([[], ['M1'], ['M1']]);

    // ---- people who work at one branch ----
    const invite = (body: Json, headers: Headers = auth) => call('POST', '/users', body, headers);
    expect((await invite({ name: 'Kavitha', phone: `8${suffix}2`, role: 'manager', branchScope: [anna] })).status).toBe(201);
    expect((await invite({ name: 'Selvam', phone: `8${suffix}3`, role: 'manager' })).status).toBe(201);
    const deviRow = await invite({ name: 'Devi', phone: `8${suffix}4`, role: 'staff', branchScope: [anna] });
    const raviRow = await invite({ name: 'Ravi', phone: `8${suffix}5`, role: 'cashier', branchScope: [main] });
    expect([deviRow.status, raviRow.status]).toEqual([201, 201]);
    const signedIn = async (phone: string): Promise<Headers> => ({ authorization: `Bearer ${(await signIn(phone)).token}`, 'x-org-id': orgId });
    const kavitha = await signedIn(`8${suffix}2`);
    const selvam = await signedIn(`8${suffix}3`);
    const devi = await signedIn(`8${suffix}4`);

    // She is shown her branch and nothing of the others.
    const hers = await branchesOf(kavitha);
    expect([names(hers), hers['limit'], hers['can']]).toEqual([[['Anna Nagar', 'open']], null, { manage: false, edit: true }]);
    expect(rows((await call('GET', '/organisations/current', undefined, kavitha)).json['branches']).map((b) => b['name'])).toEqual(['Anna Nagar']);
    // A manager without a list works everywhere, and still cannot add a branch: that is the owner's.
    expect(names(await branchesOf(selvam))).toHaveLength(3);
    expect((await add({ name: 'Tambaram' }, selvam)).status).toBe(403);

    // Stock: without naming a branch she gets her own; naming another is refused, for every list there is.
    expect([await onHand(rice, '', kavitha), await onHand(rice, `?branchId=${anna}`, kavitha), await expiring('', kavitha)]).toEqual([5, 5, ['M1']]);
    for (const url of [
      `/inventory/levels?branchId=${main}`,
      `/inventory/movements?variantId=${rice}&branchId=${main}`,
      `/inventory/batches?variantId=${milk}&branchId=${main}`,
      `/inventory/expiry?branchId=${main}`,
      `/inventory/low-stock?branchId=${main}`,
      `/inventory/exceptions?branchId=${main}`,
      `/inventory/counts?branchId=${main}`,
      `/purchases/bills?branchId=${main}`,
    ]) {
      expect([url, ...(await refused(call('GET', url, undefined, kavitha)))]).toEqual([url, ...NOT_HERE]);
    }
    // An item's history without a branch is her branch's history: the 20 kg of the main shop are not in it.
    expect(rows((await call('GET', `/inventory/movements?variantId=${rice}`, undefined, kavitha)).json).map((m) => m['qtyDelta'])).toEqual([5]);
    expect(rows((await call('GET', `/inventory/movements?variantId=${rice}`, undefined, auth)).json).map((m) => m['qtyDelta']).sort()).toEqual([20, 5]);
    expect(await refused(adjust({ branchId: main, variantId: rice, reason: 'adjustment', quantity: 1 }, kavitha))).toEqual(NOT_HERE);
    expect((await adjust({ branchId: anna, variantId: rice, reason: 'adjustment', quantity: 1 }, kavitha)).status).toBe(201);
    expect([await onHand(rice, `?branchId=${main}`), await onHand(rice, `?branchId=${anna}`)]).toEqual([20, 6]);

    // Counts.
    const startCount = (branchId: string, headers: Headers = auth) => call('POST', '/inventory/counts', { branchId }, headers);
    const mainCount = await startCount(main);
    expect(mainCount.status).toBe(201);
    const cm = mainCount.json['id'] as string;
    expect(await refused(startCount(main, kavitha))).toEqual(NOT_HERE);
    const annaCount = await startCount(anna, kavitha);
    expect(annaCount.status).toBe(201);
    const ca = annaCount.json['id'] as string;
    expect(rows((await call('GET', '/inventory/counts', undefined, kavitha)).json).map((c) => c['id'])).toEqual([ca]);
    expect(rows((await call('GET', '/inventory/counts', undefined, auth)).json).map((c) => c['id']).sort()).toEqual([ca, cm].sort());
    const mainLine = await call('PUT', `/inventory/counts/${cm}/lines`, { variantId: rice, countedQty: 20 }, auth);
    expect(mainLine.status).toBe(200);
    const mainLineId = (mainLine.json['parts'] as Json[])[0]['lineId'] as string;
    expect(await refused(call('GET', `/inventory/counts/${cm}`, undefined, kavitha))).toEqual(NOT_HERE);
    expect(await refused(call('PUT', `/inventory/counts/${cm}/lines`, { variantId: rice, countedQty: 19 }, kavitha))).toEqual(NOT_HERE);
    expect(await refused(call('PUT', `/inventory/counts/${cm}/lines`, { variantId: rice, countedQty: 19 }, devi))).toEqual(NOT_HERE);
    expect(await refused(call('DELETE', `/inventory/counts/${cm}/lines/${mainLineId}`, undefined, kavitha))).toEqual(NOT_HERE);
    expect(await refused(call('POST', `/inventory/counts/${cm}/post`, {}, kavitha))).toEqual(NOT_HERE);
    expect(await refused(call('POST', `/inventory/counts/${cm}/cancel`, { reason: 'Not my branch' }, kavitha))).toEqual(NOT_HERE);
    // Whoever counts at her own branch goes on as before.
    expect((await call('PUT', `/inventory/counts/${ca}/lines`, { variantId: rice, countedQty: 6 }, devi)).status).toBe(200);
    expect((await call('GET', `/inventory/counts/${cm}`, undefined, auth)).json).toMatchObject({ status: 'open', counted: 1 });
    expect((await call('POST', `/inventory/counts/${cm}/cancel`, { reason: 'Started to try the access rules' }, auth)).status).toBe(200);

    // Purchase bills.
    const supplierId = (await call('POST', '/purchases/suppliers', { name: 'Sri Balaji Agencies' }, auth)).json['id'] as string;
    const bill = (branchId: string, supplierInvoiceNo: string, headers: Headers = auth) => call('POST', '/purchases/bills', { branchId, supplierId, supplierInvoiceNo, lines: [{ variantId: rice, qty: 10, unitCost: 50 }] }, headers);
    const mainBill = await bill(main, 'B-1');
    expect(mainBill.status).toBe(201);
    const bm = mainBill.json['id'] as string;
    expect(await refused(bill(main, 'B-2', kavitha))).toEqual(NOT_HERE);
    expect(await refused(call('POST', '/purchases/bills/preview', { branchId: main, supplierId, lines: [{ variantId: rice, qty: 1, unitCost: 50 }] }, kavitha))).toEqual(NOT_HERE);
    expect(rows((await call('GET', '/purchases/bills', undefined, kavitha)).json)).toEqual([]);
    const annaBill = await bill(anna, 'B-2', kavitha);
    expect(annaBill.status).toBe(201);
    const ba = annaBill.json['id'] as string;
    expect(rows((await call('GET', '/purchases/bills', undefined, kavitha)).json).map((b) => [b['id'], b['branchId']])).toEqual([[ba, anna]]);
    expect(rows((await call('GET', `/purchases/bills?branchId=${main}`, undefined, auth)).json).map((b) => b['id'])).toEqual([bm]);
    expect(rows((await call('GET', '/purchases/bills', undefined, auth)).json)).toHaveLength(2);
    expect(await refused(call('GET', `/purchases/bills/${bm}`, undefined, kavitha))).toEqual(NOT_HERE);
    expect(await refused(call('POST', `/purchases/bills/${bm}/cancel`, { reason: 'Not my branch' }, kavitha))).toEqual(NOT_HERE);
    expect(await refused(call('POST', `/purchases/bills/${bm}/returns`, { lines: [] }, kavitha))).toEqual(NOT_HERE);
    expect([await onHand(rice, `?branchId=${main}`), await onHand(rice, `?branchId=${anna}`)]).toEqual([30, 16]);

    // Counters.
    const counter = (branchId: string, code: string, headers: Headers = auth) => call('POST', '/terminals', { branchId, code, name: `Counter ${code}` }, headers);
    expect(await refused(counter(main, 'T1', kavitha))).toEqual(NOT_HERE);
    const annaCounter = await counter(anna, 'T1', kavitha);
    const mainCounter = await counter(main, 'T1');
    expect([annaCounter.status, mainCounter.status]).toEqual([201, 201]);
    const annaCounterId = (annaCounter.json['terminal'] as Json)['id'] as string;
    const mainCounterId = (mainCounter.json['terminal'] as Json)['id'] as string;
    expect(rows((await call('GET', '/terminals', undefined, kavitha)).json).map((t) => t['id'])).toEqual([annaCounterId]);
    expect(rows((await call('GET', '/terminals', undefined, auth)).json)).toHaveLength(2);
    expect(await refused(call('POST', `/terminals/${mainCounterId}/deactivate`, {}, kavitha))).toEqual(NOT_HERE);
    expect((await branchesOf())['branches']).toMatchObject([{ counters: 1 }, { counters: 1 }, { counters: 0 }]);
    // A registered counter is at its branch and nowhere else.
    const registered = await call('POST', '/terminals/register', { code: annaCounter.json['registrationCode'], devicePublicKey: 'ed25519:test' });
    expect([registered.status, registered.json['branchId']]).toEqual([200, anna]);
    const device = { authorization: `Device ${registered.json['deviceToken']}` };
    expect(names(await branchesOf(device))).toEqual([['Anna Nagar', 'open']]);
    expect(await onHand(rice, '', device)).toBe(16);
    expect(await refused(call('GET', `/inventory/levels?branchId=${main}`, undefined, device))).toEqual(NOT_HERE);

    // People: nobody hands out more than they hold, or reaches into another branch's people.
    const mala = { name: 'Mala', phone: `8${suffix}6`, role: 'cashier' };
    expect(await refused(invite(mala, kavitha))).toEqual(NOT_HERE);
    expect(await refused(invite({ ...mala, branchScope: [main] }, kavitha))).toEqual(NOT_HERE);
    expect(await refused(invite({ ...mala, branchScope: [anna, main] }, kavitha))).toEqual(NOT_HERE);
    const malaRow = await invite({ ...mala, branchScope: [anna] }, kavitha);
    expect([malaRow.status, malaRow.json['branchScope']]).toEqual([201, [anna]]);
    const change = (membershipId: unknown, body: Json, headers: Headers = auth) => call('PATCH', `/users/${String(membershipId)}`, body, headers);
    expect(await refused(change(malaRow.json['membershipId'], { branchScope: [] }, kavitha))).toEqual(NOT_HERE);
    expect(await refused(change(malaRow.json['membershipId'], { branchScope: [anna, kk] }, kavitha))).toEqual(NOT_HERE);
    expect(await refused(change(raviRow.json['membershipId'], { status: 'suspended' }, kavitha))).toEqual(NOT_HERE);
    expect(await refused(call('POST', `/users/${String(raviRow.json['membershipId'])}/pin`, {}, kavitha))).toEqual(NOT_HERE);
    expect((await change(deviRow.json['membershipId'], { role: 'cashier' }, kavitha)).status).toBe(200);
    // The owner gives any access; a person who then also works elsewhere is out of her reach.
    expect((await change(malaRow.json['membershipId'], { branchScope: [anna, kk] }, auth)).status).toBe(200);
    expect(await refused(change(malaRow.json['membershipId'], { role: 'staff' }, kavitha))).toEqual(NOT_HERE);

    // A branch's details: the manager of that branch keeps them right; its prefix and its State stay.
    const edit = (id: string, body: Json, headers: Headers = auth) => call('PATCH', `/branches/${id}`, body, headers);
    const renamed = await edit(anna, { name: 'Anna Nagar West', address: { line1: '14 Second Avenue', city: 'Chennai', pincode: '600040' }, fssaiNumber: '' }, kavitha);
    expect([renamed.status, renamed.json['name'], renamed.json['fssaiNumber'], (renamed.json['address'] as Json)['line1'], renamed.json['invoicePrefix']]).toEqual([200, 'Anna Nagar West', null, '14 Second Avenue', 'ANN']);
    expect(await refused(edit(main, { name: 'Mine now' }, kavitha))).toEqual(NOT_HERE);
    expect((await edit(anna, { name: 'Renamed by staff' }, devi)).status).toBe(403);
    expect(fields(await edit(anna, { invoicePrefix: 'AN2', stateCode: '29' }))).toEqual([['invoicePrefix', 'FIXED'], ['stateCode', 'FIXED']]);
    expect(fields(await edit(anna, { fssaiNumber: '123456789012345' }))).toEqual([['fssaiNumber', 'FSSAI_FORMAT']]);
    expect((await edit(orgId, { name: 'No such branch' })).json['code']).toBe('BRANCH_NOT_FOUND');
    expect((await edit(anna, { name: 'Anna Nagar' })).status).toBe(200);

    // ---- closing a branch ----
    const close = (id: string, headers: Headers = auth) => call('POST', `/branches/${id}/close`, { reason: 'Shop given up' }, headers);
    const reopen = (id: string, headers: Headers = auth) => call('POST', `/branches/${id}/reopen`, {}, headers);
    expect([(await close(kk, kavitha)).status, (await close(kk, selvam)).status, (await reopen(kk, selvam)).status]).toEqual([403, 403, 403]);
    const closed = await close(kk);
    expect([closed.status, closed.json['status'], typeof closed.json['closedAt']]).toEqual([200, 'closed', 'string']);
    expect(await refused(close(kk))).toEqual(CLOSED);
    expect((await branchesOf())['limit']).toEqual({ allowed: 3, open: 2 });
    // Nothing new is entered for a closed branch; what it holds stays readable.
    expect(await refused(adjust({ branchId: kk, variantId: rice, reason: 'opening', quantity: 1 }))).toEqual(CLOSED);
    expect(await refused(startCount(kk))).toEqual(CLOSED);
    expect(await refused(bill(kk, 'B-3'))).toEqual(CLOSED);
    expect(await refused(counter(kk, 'T1'))).toEqual(CLOSED);
    expect(await onHand(rice, `?branchId=${kk}`)).toBe(0);
    // A closed branch does not count towards the plan: one more can be added, and then the closed one cannot come back.
    const tambaram = await add({ name: 'Tambaram' });
    expect([tambaram.status, tambaram.json['invoicePrefix']]).toEqual([201, 'TAM']);
    expect(await refused(reopen(kk))).toEqual([409, 'PLAN_LIMIT']);
    expect((await close(tambaram.json['id'] as string)).status).toBe(200);
    expect([(await reopen(kk)).status, (await reopen(kk)).json['code']]).toEqual([200, 'BRANCH_OPEN']);

    // A branch with something left to settle is not closed: an open count, a counter that still works, stock.
    expect(await refused(close(anna))).toEqual([409, 'COUNT_OPEN']);
    expect((await call('POST', `/inventory/counts/${ca}/cancel`, { reason: 'The branch is closing' }, auth)).status).toBe(200);
    const withCounter = await close(anna);
    expect([withCounter.status, withCounter.json['code'], withCounter.json['counters']]).toEqual([409, 'BRANCH_HAS_COUNTERS', 1]);
    expect((await call('POST', `/terminals/${annaCounterId}/deactivate`, { reason: 'The branch is closing' }, auth)).status).toBe(200);
    const withStock = await close(anna);
    expect([withStock.status, withStock.json['code'], withStock.json['items'], withStock.json['batches']]).toEqual([409, 'BRANCH_HAS_STOCK', 2, 1]);
    // Stock leaves by entries that say where it went.
    expect((await adjust({ branchId: anna, variantId: rice, reason: 'adjustment', quantity: -16, note: 'Moved to the main shop' })).status).toBe(201);
    expect((await adjust({ branchId: main, variantId: rice, reason: 'adjustment', quantity: 16, note: 'From Anna Nagar' })).status).toBe(201);
    // An item that adds up to nothing while one of its batches still shows stock is not settled either.
    expect((await adjust({ branchId: anna, variantId: milk, reason: 'adjustment', quantity: -6, batchId: 'none' })).status).toBe(201);
    expect(await onHand(milk, `?branchId=${anna}`)).toBe(0);
    const withBatch = await close(anna);
    expect([withBatch.status, withBatch.json['code'], withBatch.json['items'], withBatch.json['batches']]).toEqual([409, 'BRANCH_HAS_STOCK', 0, 1]);
    expect((await adjust({ branchId: anna, variantId: milk, reason: 'adjustment', quantity: 6, batchId: 'none' })).status).toBe(201);
    const milkBatch = ((await call('GET', `/inventory/batches?variantId=${milk}&branchId=${anna}`, undefined, auth)).json['batches'] as Json[])[0]['batchId'] as string;
    expect((await adjust({ branchId: anna, variantId: milk, reason: 'wastage', quantity: 6, batchId: milkBatch, note: 'Given away before closing' })).status).toBe(201);
    expect((await close(anna)).status).toBe(200);
    // Whoever worked only there still sees it, closed, with its history, and can enter nothing for it.
    expect(names(await branchesOf(kavitha))).toEqual([['Anna Nagar', 'closed']]);
    expect(await refused(adjust({ branchId: anna, variantId: rice, reason: 'adjustment', quantity: 1 }, kavitha))).toEqual(CLOSED);
    expect(await refused(call('POST', `/purchases/bills/${ba}/cancel`, { reason: 'Entered twice' }, kavitha))).toEqual(CLOSED);
    expect(await refused(call('POST', `/purchases/bills/${ba}/returns`, { lines: [] }, kavitha))).toEqual(CLOSED);
    expect(rows((await call('GET', `/inventory/movements?variantId=${rice}&branchId=${anna}`, undefined, kavitha)).json).map((m) => m['qtyDelta'])).toEqual([-16, 10, 1, 5]);
    expect((await call('GET', `/purchases/bills/${ba}`, undefined, kavitha)).status).toBe(200);
    // A shop keeps one open branch.
    expect((await close(kk)).status).toBe(200);
    expect(await refused(close(main))).toEqual([409, 'LAST_BRANCH']);

    // ---- two things at the same moment ----
    // One place left in the plan and two branches asked for at once: one is added.
    expect((await reopen(kk)).status).toBe(200);
    const together = await Promise.all([add({ name: 'Velachery' }), add({ name: 'Porur' })]);
    expect(together.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(together.find((r) => r.status === 409)?.json['code']).toBe('PLAN_LIMIT');
    // A branch being closed and an entry for it: the entry comes first and the branch stays open, or the branch closes and the entry is refused.
    for (let round = 0; round < 4; round += 1) {
      const [closing, entering] = await Promise.all([close(kk), adjust({ branchId: kk, variantId: rice, reason: 'adjustment', quantity: 1 })]);
      expect([[200, 409], [409, 201]]).toContainEqual([closing.status, entering.status]);
      if (closing.status === 200) {
        expect(entering.json['code']).toBe('BRANCH_CLOSED');
        expect((await reopen(kk)).status).toBe(200);
      } else {
        expect(closing.json['code']).toBe('BRANCH_HAS_STOCK');
        expect((await adjust({ branchId: kk, variantId: rice, reason: 'adjustment', quantity: -1 })).status).toBe(201);
      }
    }

    // ---- what the database itself holds to, and what is left in it ----
    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      const inOrg = <T>(run: Parameters<typeof withTenant<T>>[2]) => withTenant(handle.db, { orgId }, run);
      const answer = async (statement: ReturnType<typeof sql>) => {
        try {
          await inOrg((tx) => tx.execute(statement));
          return 'accepted';
        } catch (error) {
          const cause = ((error as { cause?: unknown }).cause ?? error) as { code?: string; constraint?: string };
          return `${cause.code}:${cause.constraint ?? ''}`;
        }
      };
      const insert = (prefix: string) => sql`INSERT INTO core.branch (org_id, code, name, invoice_prefix) VALUES (${orgId}, 'X1', 'Written around the application', ${prefix})`;
      // A prefix that begins with another's, or that another begins with, whoever writes it.
      expect([await answer(insert('KKN')), await answer(insert('MU')), await answer(sql`UPDATE core.branch SET invoice_prefix = 'TA' WHERE id = ${kk}`)]).toEqual(Array(3).fill('23505:branch_invoice_prefix_distinct'));
      expect(await answer(insert('qq'))).toBe('23514:branch_invoice_prefix_ck');
      // Closed says when; and a branch is never deleted.
      expect(await answer(sql`UPDATE core.branch SET status = 'closed' WHERE id = ${main}`)).toBe('23514:branch_closed_at_ck');
      expect(await answer(sql`DELETE FROM core.branch WHERE id = ${kk}`)).toBe('42501:');

      const all = await inOrg((tx) => tx.execute(sql`SELECT name, invoice_prefix, status FROM core.branch ORDER BY id`));
      const prefixes = all.rows.map((r) => String(r['invoice_prefix']));
      expect(prefixes.slice(0, 4)).toEqual(['MUR', 'ANN', 'KK', 'TAM']);
      expect(prefixes).toHaveLength(5);
      for (const a of prefixes) for (const b of prefixes) if (a !== b) expect([a, b, a.startsWith(b)]).toEqual([a, b, false]);
      // Every change to a branch is in the audit trail, and closings less reopenings is what is closed now.
      const trail = await inOrg((tx) => tx.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.entity, 'branch')));
      const times = (action: string) => trail.filter((t) => t.action === action).length;
      expect([times('create'), times('update')]).toEqual([4, 2]);
      expect(times('close') - times('reopen')).toBe(all.rows.filter((r) => r['status'] === 'closed').length);
      // No stock is left at a closed branch.
      const stranded = await inOrg((tx) =>
        tx.execute(sql`SELECT b.name FROM inventory.stock_snapshot s JOIN inventory.location l ON l.id = s.location_id JOIN core.branch b ON b.id = l.branch_id WHERE b.status = 'closed' AND s.qty_on_hand <> 0`),
      );
      expect(stranded.rows).toEqual([]);
    } finally {
      await handle.close();
    }
  }, 120_000);

  it('moves stock between branches: out of the source when it is sent, on its way until the destination says what arrived, short goods written off there, and taken back while on its way (AC-INV-010, ADR-020)', async () => {
    // Numbers of their own: the other scenarios have used up the ones built on `suffix`.
    const alt = String((Number(suffix) + 1) % 100_000_000).padStart(8, '0');
    const owner = await signIn(`9${alt}0`);
    const auth = { authorization: `Bearer ${owner.token}` };
    const created = await call('POST', '/organisations', { legalName: 'Murugan Stores', tradeName: 'Murugan Stores', gstScheme: 'unregistered', ownerName: 'Murugan' }, auth);
    expect(created.status).toBe(201);
    const orgId = (created.json['organisation'] as Json)['id'] as string;
    type Headers = Record<string, string>;
    const rows = (json: unknown) => json as Json[];
    const fields = (r: { json: Json }) => ((r.json['errors'] as Json[] | undefined) ?? []).map((e) => [e['field'], e['code']]);
    const refused = async (r: Promise<{ status: number; json: Json }>) => {
      const answer = await r;
      return [answer.status, answer.json['code']];
    };
    const main = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0])['id'] as string;
    const anna = (await call('POST', '/branches', { name: 'Anna Nagar', nameTa: 'அண்ணா நகர்' }, auth)).json['id'] as string;
    const kk = (await call('POST', '/branches', { name: 'KK Nagar' }, auth)).json['id'] as string;
    expect((await call('POST', `/branches/${kk}/close`, {}, auth)).status).toBe(200);
    const today = todayInIndia();
    const make = async (body: Json) => {
      const made = await call('POST', '/catalogue/products', body, auth);
      expect(made.status).toBe(201);
      return (made.json['variant'] as Json)['id'] as string;
    };
    const rice = await make({ name: 'Ponni Rice', name_ta: 'பொன்னி அரிசி', unit: 'kg', tax_class: '5%', hsn: '1006', selling_price: 62.5, cost_price: 50, is_loose: true });
    const soap = await make({ name: 'Bath Soap 100 g', tax_class: '18%', selling_price: 30, cost_price: 20 });
    const milk = await make({ name: 'Milk 500 ml', tax_class: 'NIL', selling_price: 30, cost_price: 20, track_batches: true });
    const tea = await make({ name: 'Tea 250 g', tax_class: '5%', selling_price: 120 });
    const adjust = (body: Json, headers: Headers = auth) => call('POST', '/inventory/adjustments', body, headers);
    for (const [variantId, quantity] of [[rice, 20], [soap, 12], [tea, 5]] as const) expect((await adjust({ branchId: main, variantId, reason: 'opening', quantity })).status).toBe(201);
    expect((await adjust({ branchId: main, variantId: milk, reason: 'opening', quantity: 6, batch: { batchNo: 'M1', expiryDate: addDays(today, 5) } })).status).toBe(201);
    expect((await adjust({ branchId: main, variantId: milk, reason: 'opening', quantity: 10, batch: { batchNo: 'M2', expiryDate: addDays(today, 40) } })).status).toBe(201);
    const m1 = (((await call('GET', `/inventory/batches?variantId=${milk}&branchId=${main}`, undefined, auth)).json['batches'] as Json[]).find((b) => b['batchNo'] === 'M1') as Json)['batchId'] as string;
    const level = async (branchId: string, variantId: string, headers: Headers = auth) => rows((await call('GET', `/inventory/levels?branchId=${branchId}`, undefined, headers)).json).find((r) => r['variantId'] === variantId) as Json;
    /** On hand and on its way, for the four items at one branch. */
    const stock = async (branchId: string) => {
      const out: Array<[unknown, unknown]> = [];
      for (const variantId of [rice, soap, milk, tea]) {
        const row = await level(branchId, variantId);
        out.push([row['onHand'], row['incoming']]);
      }
      return out;
    };
    const ledger = async (branchId: string, variantId: string) => rows((await call('GET', `/inventory/movements?variantId=${variantId}&branchId=${branchId}`, undefined, auth)).json).map((m) => [m['reason'], m['qtyDelta'], m['transferNo'], m['note']]);

    // People: a manager at each end, each limited to their branch; staff at the destination; a manager of a third branch.
    const invite = (body: Json) => call('POST', '/users', body, auth);
    expect((await invite({ name: 'Kavitha', phone: `9${alt}1`, role: 'manager', branchScope: [anna] })).status).toBe(201);
    expect((await invite({ name: 'Devi', phone: `9${alt}2`, role: 'staff', branchScope: [anna] })).status).toBe(201);
    expect((await invite({ name: 'Selvam', phone: `9${alt}3`, role: 'manager', branchScope: [main] })).status).toBe(201);
    expect((await invite({ name: 'Ravi', phone: `9${alt}4`, role: 'manager', branchScope: [kk] })).status).toBe(201);
    const signedIn = async (phone: string): Promise<Headers> => ({ authorization: `Bearer ${(await signIn(phone)).token}`, 'x-org-id': orgId });
    const kavitha = await signedIn(`9${alt}1`);
    const devi = await signedIn(`9${alt}2`);
    const selvam = await signedIn(`9${alt}3`);
    const ravi = await signedIn(`9${alt}4`);

    const send = (body: Json, headers: Headers = auth) => call('POST', '/inventory/transfers', { fromBranchId: main, toBranchId: anna, ...body }, headers);
    const receive = (id: string, body: Json, headers: Headers = kavitha) => call('POST', `/inventory/transfers/${id}/receive`, body, headers);
    const cancel = (id: string, body: Json, headers: Headers = selvam) => call('POST', `/inventory/transfers/${id}/cancel`, body, headers);
    const one = (id: string, headers: Headers = auth) => call('GET', `/inventory/transfers/${id}`, undefined, headers);
    const listed = async (query: string, headers: Headers = auth) => rows((await call('GET', `/inventory/transfers${query}`, undefined, headers)).json).map((t) => [t['docNo'], t['status'], t['direction']]);
    const lineOf = (view: Json, variantId: string) => (view['lines'] as Json[]).find((l) => l['variantId'] === variantId) as Json;

    // ---- where goods can go: the shop's other open branches, by name ----
    expect(rows((await call('GET', `/inventory/transfers/destinations?fromBranchId=${main}`, undefined, auth)).json).map((b) => b['name'])).toEqual(['Anna Nagar']);
    expect(rows((await call('GET', `/inventory/transfers/destinations?fromBranchId=${anna}`, undefined, kavitha)).json).map((b) => b['name'])).toEqual(['Murugan Stores']);
    expect(await refused(call('GET', `/inventory/transfers/destinations?fromBranchId=${main}`, undefined, kavitha))).toEqual([403, 'BRANCH_NOT_ALLOWED']);

    // ---- what cannot be sent ----
    expect(fields(await send({}))).toEqual([['lines', 'NO_LINES']]);
    expect(fields(await send({ toBranchId: main, lines: [{ variantId: rice, qty: 1 }] }))).toEqual([['toBranchId', 'SAME_BRANCH']]);
    expect(fields(await send({ toBranchId: undefined, lines: [{ variantId: rice, qty: 1 }] }))).toEqual([['toBranchId', 'DESTINATION_NEEDED']]);
    expect(fields(await send({ lines: [{ variantId: rice, qty: 0 }, { variantId: soap, qty: 1.5 }, { variantId: tea, qty: '2' }] }))).toEqual([['lines.0.qty', 'QTY_NEEDED'], ['lines.2.qty', 'QTY_NEEDED']]);
    expect(fields(await send({ lines: [{ variantId: rice, qty: 1.2345 }, { variantId: soap, qty: 1.5 }] }))).toEqual([['lines.0.qty', 'QTY_DECIMALS'], ['lines.1.qty', 'QTY_WHOLE']]);
    // An item kept by batch says which batch goes; a batch belongs to its item.
    expect(fields(await send({ lines: [{ variantId: milk, qty: 1 }] }))).toEqual([['lines.0.batchId', 'BATCH_REQUIRED']]);
    expect(fields(await send({ lines: [{ variantId: milk, qty: 1, batchId: 'none' }] }))).toEqual([['lines.0.batchId', 'BATCH_REQUIRED']]);
    expect(fields(await send({ lines: [{ variantId: rice, qty: 1, batchId: m1 }] }))).toEqual([['lines.0.batchId', 'BATCH_NOT_FOUND']]);
    expect(fields(await send({ lines: [{ variantId: rice, qty: 1 }, { variantId: rice, qty: 2 }] }))).toEqual([['lines.1.variantId', 'DUPLICATE_LINE']]);
    expect(fields(await send({ lines: [{ variantId: orgId, qty: 1 }] }))).toEqual([['lines.0.variantId', 'PRODUCT_NOT_FOUND']]);
    // A closed branch receives nothing; a branch of another shop does not exist here.
    expect(await refused(send({ toBranchId: kk, lines: [{ variantId: rice, qty: 1 }] }))).toEqual([409, 'BRANCH_CLOSED']);
    expect(await refused(send({ toBranchId: orgId, lines: [{ variantId: rice, qty: 1 }] }))).toEqual([404, 'BRANCH_NOT_FOUND']);
    // Whoever sends works at the source, and may change stock.
    expect(await refused(send({ lines: [{ variantId: rice, qty: 1 }] }, kavitha))).toEqual([403, 'BRANCH_NOT_ALLOWED']);
    expect((await call('POST', '/inventory/transfers', { fromBranchId: anna, toBranchId: main, lines: [{ variantId: rice, qty: 1 }] }, devi)).status).toBe(403);
    // A shop that blocks negative stock cannot send what it does not have.
    expect((await call('PUT', '/settings/inventory.negative_stock', { value: 'block' }, auth)).status).toBe(200);
    expect(await refused(send({ lines: [{ variantId: rice, qty: 25 }] }))).toEqual([409, 'NEGATIVE_STOCK']);
    expect((await call('PUT', '/settings/inventory.negative_stock', { value: 'warn' }, auth)).status).toBe(200);
    // None of that wrote anything.
    expect([await listed(''), await stock(main), await stock(anna)]).toEqual([[], [[20, 0], [12, 0], [16, 0], [5, 0]], [[0, 0], [0, 0], [0, 0], [0, 0]]]);

    // ---- sent: out of the source at once, into nobody's stock, and visible as on its way (AC-INV-010) ----
    const sent = await send({ note: 'Weekly stock', lines: [{ variantId: rice, qty: 8 }, { variantId: soap, qty: 5 }, { variantId: milk, qty: 4, batchId: m1 }, { variantId: tea, qty: 2 }] }, selvam);
    expect(sent.status).toBe(201);
    const t1 = sent.json['id'] as string;
    const no1 = sent.json['docNo'] as string;
    expect(no1).toMatch(/^TMUR\/[0-9]{2}\/000001$/);
    expect(no1.length).toBeLessThanOrEqual(16);
    expect(sent.json).toMatchObject({ status: 'in_transit', from: { id: main, name: 'Murugan Stores' }, to: { id: anna, name: 'Anna Nagar', nameTa: 'அண்ணா நகர்' }, note: 'Weekly stock', sentBy: 'Selvam', closedAt: null, closeReason: null, value: 580, unvalued: 1, can: { receive: false, cancel: true }, shop: { legalName: 'Murugan Stores', gstin: null } });
    expect((sent.json['lines'] as Json[]).map((l) => [l['lineNo'], l['name'], l['part'], l['batchNo'], l['qtySent'], l['qtyReceived'], l['short'], l['value'], l['hsnCode']])).toEqual([
      [1, 'Ponni Rice', 'item', null, 8, null, null, 400, '1006'],
      [2, 'Bath Soap 100 g', 'item', null, 5, null, null, 100, null],
      [3, 'Milk 500 ml', 'batch', 'M1', 4, null, null, 80, null],
      [4, 'Tea 250 g', 'item', null, 2, null, null, null, null],
    ]);
    expect([await stock(main), await stock(anna)]).toEqual([
      [[12, 0], [7, 0], [12, 0], [3, 0]],
      [[0, 8], [0, 5], [0, 4], [0, 2]],
    ]);
    expect(await ledger(main, rice)).toEqual([['transfer_out', -8, no1, null], ['opening', 20, null, null]]);
    expect(await ledger(anna, rice)).toEqual([]);
    // Either end sees it, each from its own side; a branch that is neither end does not.
    expect([await listed(`?branchId=${main}`), await listed(`?branchId=${anna}`), await listed('?status=in_transit'), await listed('?status=received')]).toEqual([[[no1, 'in_transit', 'out']], [[no1, 'in_transit', 'in']], [[no1, 'in_transit', null]], []]);
    expect([await listed('', kavitha), await listed('', selvam), await listed('', ravi)]).toEqual([[[no1, 'in_transit', null]], [[no1, 'in_transit', null]], []]);
    expect(await refused(call('GET', `/inventory/transfers?branchId=${main}`, undefined, kavitha))).toEqual([403, 'BRANCH_NOT_ALLOWED']);
    expect([(await one(t1, kavitha)).json['can'], (await one(t1, selvam)).json['can'], (await one(t1, devi)).json['can'], (await one(t1)).json['can']]).toEqual([
      { receive: true, cancel: false },
      { receive: false, cancel: true },
      { receive: false, cancel: false },
      { receive: true, cancel: true },
    ]);
    expect(await refused(one(t1, ravi))).toEqual([403, 'BRANCH_NOT_ALLOWED']);
    expect((await one(orgId)).json['code']).toBe('TRANSFER_NOT_FOUND');

    // ---- received: whoever receives works at the destination and says what arrived of every line ----
    const all = [{ variantId: rice, qty: 8 }, { variantId: soap, qty: 5 }, { variantId: milk, qty: 4 }, { variantId: tea, qty: 2 }];
    const answers = (view: Json, changed: Record<string, unknown> = {}) => all.map((a) => ({ lineId: lineOf(view, a.variantId)['id'], qtyReceived: a.variantId in changed ? changed[a.variantId] : a.qty }));
    expect(await refused(receive(t1, { lines: answers(sent.json) }, selvam))).toEqual([403, 'BRANCH_NOT_ALLOWED']);
    expect((await receive(t1, { lines: answers(sent.json) }, devi)).status).toBe(403);
    expect(fields(await receive(t1, { lines: answers(sent.json).slice(0, 3) }))).toEqual([['lines.3.qtyReceived', 'RECEIPT_INCOMPLETE']]);
    expect(fields(await receive(t1, { lines: answers(sent.json, { [rice]: 9 }) }))).toEqual([['lines.0.qtyReceived', 'RECEIVED_MORE']]);
    expect(fields(await receive(t1, { lines: answers(sent.json, { [soap]: 4.5 }) }))).toEqual([['lines.1.qtyReceived', 'QTY_DECIMALS']]);
    expect(fields(await receive(t1, { lines: answers(sent.json, { [soap]: 4 }) }))).toEqual([['reason', 'SHORT_REASON']]);
    expect(fields(await receive(t1, { lines: answers(sent.json, { [soap]: 4 }), reason: 'x' }))).toEqual([['reason', 'SHORT_REASON']]);
    expect([await stock(main), await stock(anna)]).toEqual([[[12, 0], [7, 0], [12, 0], [3, 0]], [[0, 8], [0, 5], [0, 4], [0, 2]]]);
    const got = await receive(t1, { lines: answers(sent.json, { [soap]: 4 }), reason: 'One soap crushed in the bag' });
    expect(got.status).toBe(200);
    expect(got.json).toMatchObject({ status: 'received', closedBy: 'Kavitha', closeReason: 'One soap crushed in the bag', can: { receive: false, cancel: false } });
    expect((got.json['lines'] as Json[]).map((l) => [l['name'], l['qtySent'], l['qtyReceived'], l['short']])).toEqual([['Ponni Rice', 8, 8, 0], ['Bath Soap 100 g', 5, 4, 1], ['Milk 500 ml', 4, 4, 0], ['Tea 250 g', 2, 2, 0]]);
    // Only now is it in the destination's stock; nothing is on its way; the source is as it was.
    expect([await stock(main), await stock(anna)]).toEqual([[[12, 0], [7, 0], [12, 0], [3, 0]], [[8, 0], [4, 0], [4, 0], [2, 0]]]);
    // All that was sent came into the records, and what was short left them again in the same step, with the reason.
    expect(await ledger(anna, soap)).toEqual([['wastage', -1, no1, 'One soap crushed in the bag'], ['transfer_in', 5, no1, null]]);
    expect(await ledger(main, soap)).toEqual([['transfer_out', -5, no1, null], ['opening', 12, null, null]]);
    // The batch went with its goods: the same batch, with its date, now shows stock at both branches.
    const batchesAt = async (branchId: string) => ((await call('GET', `/inventory/batches?variantId=${milk}&branchId=${branchId}`, undefined, auth)).json['batches'] as Json[]).map((b) => [b['batchNo'], b['onHand'], b['expiryDate']]);
    expect([await batchesAt(main), await batchesAt(anna)]).toEqual([[['M1', 2, addDays(today, 5)], ['M2', 10, addDays(today, 40)]], [['M1', 4, addDays(today, 5)]]]);
    // A transfer is received once, and what is received is not taken back.
    expect(await refused(receive(t1, { lines: answers(sent.json) }))).toEqual([409, 'TRANSFER_CLOSED']);
    expect(await refused(cancel(t1, { reason: 'Changed my mind' }))).toEqual([409, 'TRANSFER_CLOSED']);

    // ---- taken back while it is on its way: the goods are at the source again ----
    const second = await send({ lines: [{ variantId: rice, qty: 5 }] });
    const t2 = second.json['id'] as string;
    const no2 = second.json['docNo'] as string;
    expect(no2).toBe(no1.replace('000001', '000002'));
    expect([(await level(main, rice))['onHand'], (await level(anna, rice))['incoming']]).toEqual([7, 5]);
    expect(await refused(cancel(t2, { reason: 'Not ours to cancel' }, kavitha))).toEqual([403, 'BRANCH_NOT_ALLOWED']);
    expect(fields(await cancel(t2, {}))).toEqual([['reason', 'CANCEL_REASON']]);
    const back = await cancel(t2, { reason: 'Sent to the wrong branch' });
    expect([back.status, back.json['status'], back.json['closeReason'], back.json['closedBy']]).toEqual([200, 'cancelled', 'Sent to the wrong branch', 'Selvam']);
    expect([(await level(main, rice))['onHand'], (await level(anna, rice))['onHand'], (await level(anna, rice))['incoming']]).toEqual([12, 8, 0]);
    expect((await ledger(main, rice)).slice(0, 2)).toEqual([['transfer_out', 5, no2, 'Sent to the wrong branch'], ['transfer_out', -5, no2, null]]);
    expect(await refused(receive(t2, { lines: [{ lineId: lineOf(second.json, rice)['id'], qtyReceived: 5 }] }))).toEqual([409, 'TRANSFER_CLOSED']);

    // ---- a count taken before the goods arrived stays good, shortage and all ----
    const count = await call('POST', '/inventory/counts', { branchId: anna }, kavitha);
    expect(count.status).toBe(201);
    expect((await call('PUT', `/inventory/counts/${count.json['id']}/lines`, { variantId: soap, countedQty: 4 }, kavitha)).status).toBe(200);
    const third = await send({ lines: [{ variantId: soap, qty: 3 }] });
    expect((await receive(third.json['id'] as string, { lines: [{ lineId: lineOf(third.json, soap)['id'], qtyReceived: 2 }], reason: 'One missing from the carton' })).status).toBe(200);
    expect((await call('POST', `/inventory/counts/${count.json['id']}/post`, {}, kavitha)).status).toBe(200);
    expect([(await level(anna, soap))['onHand'], (await level(main, soap))['onHand']]).toEqual([6, 4]);

    // ---- a branch with goods on their way from it or to it is not closed ----
    const fourth = await send({ lines: [{ variantId: rice, qty: 1 }] });
    const no4 = fourth.json['docNo'] as string;
    for (const branchId of [anna, main]) {
      const closing = await call('POST', `/branches/${branchId}/close`, {}, auth);
      expect([closing.status, closing.json['code'], closing.json['docNo']]).toEqual([409, 'TRANSFER_ON_ITS_WAY', no4]);
    }
    expect((await cancel(fourth.json['id'] as string, { reason: 'Only to try the closing rule' })).status).toBe(200);

    // ---- two things at the same moment ----
    // Two transfers sent at once take the next two numbers. They carry different items, so nothing but the numbering makes them wait for each other.
    const pair = await Promise.all([send({ lines: [{ variantId: rice, qty: 1 }] }), send({ lines: [{ variantId: soap, qty: 1 }] })]);
    expect(pair.map((r) => r.status)).toEqual([201, 201]);
    expect(pair.map((r) => r.json['docNo']).sort()).toEqual([no1.replace('000001', '000005'), no1.replace('000001', '000006')]);
    // The same transfer received and cancelled at once: one of the two happens, and the goods are in one place.
    const before = [(await level(main, rice))['onHand'] as number, (await level(anna, rice))['onHand'] as number];
    const p1 = { id: pair[0].json['id'] as string, line: lineOf(pair[0].json, rice)['id'] };
    const p2 = { id: pair[1].json['id'] as string, line: lineOf(pair[1].json, soap)['id'] };
    const race = await Promise.all([receive(p1.id, { lines: [{ lineId: p1.line, qtyReceived: 1 }] }), cancel(p1.id, { reason: 'Both at once' })]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(race.find((r) => r.status === 409)?.json['code']).toBe('TRANSFER_CLOSED');
    const after = [(await level(main, rice))['onHand'] as number, (await level(anna, rice))['onHand'] as number];
    expect([after[0] + after[1], after]).toEqual([before[0] + before[1] + 1, race[0].status === 200 ? [before[0], before[1] + 1] : [before[0] + 1, before[1]]]);
    // The same receipt sent twice at once is applied once.
    const twice = await Promise.all([1, 2].map(() => receive(p2.id, { lines: [{ lineId: p2.line, qtyReceived: 1 }] })));
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
    expect([(await level(anna, rice))['incoming'], (await level(anna, soap))['incoming'], (await level(anna, soap))['onHand']]).toEqual([0, 0, 7]);
    expect([(await one(p1.id)).json['status'], (await one(p2.id)).json['status']]).toEqual([race[0].status === 200 ? 'received' : 'cancelled', 'received']);

    // ---- what the database itself holds to, and what is left in it ----
    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      const inOrg = <T>(run: Parameters<typeof withTenant<T>>[2]) => withTenant(handle.db, { orgId }, run);
      const answer = async (statement: ReturnType<typeof sql>) => {
        try {
          await inOrg((tx) => tx.execute(statement));
          return 'accepted';
        } catch (error) {
          const cause = ((error as { cause?: unknown }).cause ?? error) as { code?: string };
          return String(cause.code);
        }
      };
      const t1Line = lineOf(got.json, rice)['id'] as string;
      // A transfer that is received or cancelled is final; a line keeps what was sent; nothing is deleted.
      expect([
        await answer(sql`UPDATE inventory.transfer SET note = 'Rewritten' WHERE id = ${t1}`),
        await answer(sql`UPDATE inventory.transfer SET status = 'in_transit', closed_at = NULL WHERE id = ${t2}`),
        await answer(sql`UPDATE inventory.transfer_line SET qty_received = 1 WHERE id = ${t1Line}`),
        await answer(sql`INSERT INTO inventory.transfer_line (org_id, transfer_id, line_no, variant_id, unit_id, part, qty_sent) SELECT org_id, transfer_id, 99, variant_id, unit_id, 'none', 1 FROM inventory.transfer_line WHERE id = ${t1Line}`),
        await answer(sql`DELETE FROM inventory.transfer_line WHERE id = ${t1Line}`),
        await answer(sql`DELETE FROM inventory.transfer WHERE id = ${t1}`),
      ]).toEqual(['23514', '23514', '23514', '23514', '42501', '42501']);
      // One on its way: what was sent cannot be changed, and it cannot be called received while a line does not say what arrived.
      const fifth = await send({ lines: [{ variantId: tea, qty: 1 }] });
      const t5 = fifth.json['id'] as string;
      expect([
        await answer(sql`UPDATE inventory.transfer_line SET qty_sent = 2 WHERE transfer_id = ${t5}`),
        await answer(sql`UPDATE inventory.transfer SET to_branch_id = ${kk} WHERE id = ${t5}`),
        await answer(sql`UPDATE inventory.transfer SET status = 'received', closed_at = now() WHERE id = ${t5}`),
        await answer(sql`UPDATE inventory.transfer SET status = 'cancelled', closed_at = now() WHERE id = ${t5}`),
      ]).toEqual(['23514', '23514', '23514', '23514']);
      expect((await cancel(t5, { reason: 'Only to try the database rules' })).status).toBe(200);

      // A transfer never makes stock appear or vanish without a row: per transfer, its rows add up to what is on its way (taken out, not yet in) less nothing else.
      const sums = await inOrg((tx) =>
        tx.execute(sql`SELECT t.status,
            sum(CASE WHEN m.reason IN ('transfer_out', 'transfer_in') THEN m.qty_delta ELSE 0 END)::float AS moved,
            sum(CASE WHEN m.reason = 'wastage' THEN m.qty_delta ELSE 0 END)::float AS written_off,
            (SELECT coalesce(sum(l2.qty_sent - l2.qty_received), 0)::float FROM inventory.transfer_line l2 WHERE l2.transfer_id = t.id) AS short
          FROM inventory.transfer t JOIN inventory.transfer_line l ON l.transfer_id = t.id JOIN inventory.stock_movement m ON m.ref_type = 'transfer_line' AND m.ref_id = l.id
          GROUP BY t.id ORDER BY t.doc_no`),
      );
      expect(sums.rows.map((r) => [r['status'], r['moved'], r['written_off'], r['short']])).toEqual([
        ['received', 0, -1, 1], // 000001: everything sent came in; one soap written off
        ['cancelled', 0, 0, 0], // 000002
        ['received', 0, -1, 1], // 000003
        ['cancelled', 0, 0, 0], // 000004
        [expect.stringMatching(/^(received|cancelled)$/), 0, 0, 0], // 000005 and 000006: the two sent at once, in either order
        [expect.stringMatching(/^(received|cancelled)$/), 0, 0, 0],
        ['cancelled', 0, 0, 0], // 000007
      ]);
      // The stored figures are still the sum of the ledger, by item and by batch, at both branches.
      const itemDrift = await inOrg((tx) =>
        tx.execute(sql`SELECT variant_id FROM inventory.stock_snapshot s FULL JOIN (SELECT location_id, variant_id, sum(qty_delta) AS total FROM inventory.stock_movement GROUP BY 1, 2) m USING (location_id, variant_id) WHERE coalesce(m.total, 0) IS DISTINCT FROM s.qty_on_hand`),
      );
      const batchDrift = await inOrg((tx) =>
        tx.execute(sql`SELECT batch_id FROM (SELECT location_id, batch_id, sum(qty_delta) AS total FROM inventory.stock_movement WHERE batch_id IS NOT NULL GROUP BY 1, 2) m FULL JOIN inventory.batch_stock b USING (location_id, batch_id) WHERE m.total IS DISTINCT FROM b.qty_on_hand`),
      );
      expect([itemDrift.rows, batchDrift.rows]).toEqual([[], []]);
      // Sending, receiving and cancelling are in the audit trail.
      const trail = await inOrg((tx) => tx.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.entity, 'transfer')));
      const times = (action: string) => trail.filter((t) => t.action === action).length;
      // Seven sent. Of the one that was received and cancelled at the same moment, whichever happened is the one on record.
      const receivedInRace = race[0].status === 200 ? 1 : 0;
      expect([times('send'), times('receive'), times('cancel')]).toEqual([7, 3 + receivedInRace, 4 - receivedInRace]);
    } finally {
      await handle.close();
    }
  }, 120_000);

  it('gives a shop barcodes of its own: numbers for items that have none, scale codes for goods sold by weight, and a scanner’s reading turned into an item, a quantity and a price (AC-INV-003, ADR-021)', async () => {
    // Numbers of their own, apart from the scenarios above.
    const alt = String((Number(suffix) + 2) % 100_000_000).padStart(8, '0');
    const owner = await signIn(`9${alt}0`);
    const auth = { authorization: `Bearer ${owner.token}` };
    const created = await call('POST', '/organisations', { legalName: 'Selvi Maligai', tradeName: 'Selvi Maligai', gstScheme: 'unregistered', ownerName: 'Selvi' }, auth);
    expect(created.status).toBe(201);
    const orgId = (created.json['organisation'] as Json)['id'] as string;
    type Headers = Record<string, string>;
    const fields = (r: { json: Json }) => ((r.json['errors'] as Json[] | undefined) ?? []).map((e) => [e['field'], e['code']]);
    const refused = async (r: Promise<{ status: number; json: Json }>) => {
      const answer = await r;
      return [answer.status, answer.json['code']];
    };
    const make = async (body: Json, headers: Headers = auth) => {
      const made = await call('POST', '/catalogue/products', body, headers);
      expect(made.status).toBe(201);
      return made.json['id'] as string;
    };
    const sugar = await make({ name: 'Sugar', name_ta: 'சர்க்கரை', unit: 'kg', tax_class: '5%', hsn: '1701', selling_price: 48, is_loose: true });
    const dal = await make({ name: 'Toor Dal', name_ta: 'துவரம் பருப்பு', unit: 'kg', tax_class: '5%', hsn: '0713', selling_price: 182, is_loose: true });
    const cloth = await make({ name: 'Cotton Cloth', unit: 'm', tax_class: '5%', selling_price: 120 });
    const soap = await make({ sku: 'SOAP-100', name: 'Bath Soap 100 g', tax_class: '18%', selling_price: 30, barcode: '8901030895470' });
    const biscuit = await make({ name: 'Biscuit', tax_class: '18%', selling_price: 10 });
    const candle = await make({ name: 'Candle', tax_class: '18%', selling_price: 5 });
    const comb = await make({ name: 'Comb', tax_class: '18%', selling_price: 15 });
    const pen = await make({ name: 'Pen', tax_class: '18%', selling_price: 10 });
    const product = async (id: string, headers: Headers = auth) => (await call('GET', `/catalogue/products/${id}`, undefined, headers)).json;
    const scaleCodeOf = async (id: string) => ((await product(id))['variant'] as Json)['scaleCode'];

    expect((await call('POST', '/users', { name: 'Mani', phone: `9${alt}1`, role: 'staff' }, auth)).status).toBe(201);
    const mani: Headers = { authorization: `Bearer ${(await signIn(`9${alt}1`)).token}`, 'x-org-id': orgId };

    // ---- the scheme ---------------------------------------------------------------
    const scheme = (headers: Headers = auth) => call('GET', '/catalogue/barcode-scheme', undefined, headers);
    const setScheme = (body: Json, headers: Headers = auth) =>
      call('PUT', '/catalogue/barcode-scheme', { itemPrefix: '04', weighedPrefix: '21', weighedItemDigits: 5, weighedVerifier: true, weighedValue: 'weight', weighedDecimals: 3, ...body }, headers);
    // A shop starts with item numbers under 04 and no barcodes that carry a weight.
    expect((await scheme()).json).toEqual({
      scheme: { itemPrefix: '04', weighedPrefix: null, weighedItemDigits: 5, weighedVerifier: false, weighedValue: 'weight', weighedDecimals: 3 },
      itemsNumbered: 0,
      largestScaleCode: null,
      can: { manage: true },
    });
    // Without them, a number that looks like one is nobody's.
    expect(await refused(call('GET', '/catalogue/scan?code=2100042702509', undefined, auth))).toEqual([404, 'CODE_NOT_KNOWN']);

    // Never a prefix that belongs to someone: not India's 890, not any other.
    for (const prefix of ['89', '890', '50', '00', '4']) expect(fields(await setScheme({ itemPrefix: prefix })), prefix).toEqual([['itemPrefix', 'PREFIX_NOT_RESTRICTED']]);
    expect(fields(await setScheme({ weighedPrefix: '89' }))).toEqual([['weighedPrefix', 'PREFIX_NOT_RESTRICTED']]);
    expect(fields(await setScheme({ weighedPrefix: '04' }))).toEqual([['weighedPrefix', 'PREFIX_NOT_RESTRICTED']]);
    expect(fields(await setScheme({ itemPrefix: '21' }))).toEqual([['weighedPrefix', 'PREFIXES_CLASH']]);
    expect(fields(await setScheme({ weighedItemDigits: 6 }))).toEqual([['weighedItemDigits', 'LAYOUT']]);
    expect(fields(await setScheme({ weighedItemDigits: 4, weighedVerifier: false }))).toEqual([['weighedItemDigits', 'LAYOUT']]);
    expect(fields(await setScheme({ weighedDecimals: 4 }))).toEqual([['weighedDecimals', 'DECIMALS']]);
    expect(fields(await setScheme({ weighedValue: 'price', weighedDecimals: 3 }))).toEqual([['weighedDecimals', 'DECIMALS']]);
    expect((await scheme()).json['itemsNumbered']).toBe(0);

    // Staff read the scheme, since a label is drawn with it; they do not change it.
    expect((await scheme(mani)).json['can']).toEqual({ manage: false });
    expect((await setScheme({}, mani)).status).toBe(403);

    const set = await setScheme({});
    expect(set.status).toBe(200);
    expect(set.json['scheme']).toEqual({ itemPrefix: '04', weighedPrefix: '21', weighedItemDigits: 5, weighedVerifier: true, weighedValue: 'weight', weighedDecimals: 3 });

    // ---- numbers for items that have none ------------------------------------------------
    const give = (id: string, headers: Headers = auth) => call('POST', `/catalogue/products/${id}/barcode`, undefined, headers);
    // The prefix, a running number of ten digits and the check digit, worked by hand from the standard.
    const first = await give(sugar);
    expect([first.status, first.json['barcodes']]).toEqual([200, ['0400000000015']]);
    expect(await refused(give(sugar))).toEqual([409, 'HAS_BARCODE']);
    // An item that came with a barcode keeps it.
    expect(await refused(give(soap))).toEqual([409, 'HAS_BARCODE']);
    expect((await give(biscuit)).json['barcodes']).toEqual(['0400000000022']);
    // Someone typed in the number the run would get to next: it is stepped over, not given twice.
    await make({ name: 'Matchbox', tax_class: '18%', selling_price: 2, barcode: '0400000000039' });
    expect((await give(candle)).json['barcodes']).toEqual(['0400000000046']);
    // Two people at once get two numbers.
    const pair = await Promise.all([give(comb), give(pen)]);
    expect(pair.map((r) => r.status)).toEqual([200, 200]);
    expect(pair.map((r) => (r.json['barcodes'] as string[])[0]).sort()).toEqual(['0400000000053', '0400000000060']);
    expect((await scheme()).json['itemsNumbered']).toBe(6);
    // The same item asked for twice at once gets one number, not two.
    const cup = await make({ name: 'Cup', tax_class: '18%', selling_price: 25 });
    const twice = await Promise.all([give(cup), give(cup)]);
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await product(cup))['barcodes']).toEqual(['0400000000077']);
    expect((await give(candle, mani)).status).toBe(403);
    expect((await give('00000000-0000-7000-8000-000000000000')).status).toBe(404);
    expect((await give('not-an-id')).status).toBe(400);

    // ---- scale codes: the item's number inside a barcode that carries a weight -------------------
    const scale = (id: string, scaleCode: unknown, headers: Headers = auth) => call('PUT', `/catalogue/products/${id}/scale-code`, { scaleCode }, headers);
    expect(((await scale(dal, 42)).json['variant'] as Json)['scaleCode']).toBe(42);
    // The next one free.
    expect(((await scale(sugar, 'next')).json['variant'] as Json)['scaleCode']).toBe(43);
    expect(((await scale(sugar, 'next')).json['variant'] as Json)['scaleCode']).toBe(43);
    // Asked for at the same moment, the next one free goes to one item each, and once to an item asked for twice.
    const rope = await make({ name: 'Rope', unit: 'm', tax_class: '18%', selling_price: 12 });
    const wire = await make({ name: 'Wire', unit: 'm', tax_class: '18%', selling_price: 30 });
    const together = await Promise.all([scale(rope, 'next'), scale(wire, 'next'), scale(rope, 'next')]);
    expect(together.map((r) => r.status)).toEqual([200, 200, 200]);
    expect([await scaleCodeOf(rope), await scaleCodeOf(wire)].sort()).toEqual([44, 45]);
    for (const id of [rope, wire]) expect((await scale(id, null)).status).toBe(200);
    // One item a code.
    const clash = await scale(cloth, 42);
    expect([clash.status, clash.json['code'], clash.json['name']]).toEqual([409, 'SCALE_CODE_IN_USE', 'Toor Dal']);
    // Only what is sold by weight or measure.
    expect(await refused(scale(soap, 7))).toEqual([422, 'UNIT_NOT_MEASURED']);
    expect(await refused(scale(soap, 'next'))).toEqual([422, 'UNIT_NOT_MEASURED']);
    // No more digits than the layout has room for; nothing that is not a whole number.
    expect(fields(await scale(cloth, 100_000))).toEqual([['scaleCode', 'SCALE_CODE_TOO_LONG']]);
    for (const wrong of [0, -1, 1.5, '42', true, undefined]) expect(fields(await scale(cloth, wrong)), String(wrong)).toEqual([['scaleCode', 'SCALE_CODE_FORMAT']]);
    expect(await scaleCodeOf(cloth)).toBeNull();
    expect((await scale(cloth, 7)).status).toBe(200);
    expect((await scale(cloth, null)).status).toBe(200);
    expect(await scaleCodeOf(cloth)).toBeNull();
    expect((await scale(cloth, 7)).status).toBe(200);
    expect((await scale(cloth, 8, mani)).status).toBe(403);
    expect((await scheme()).json['largestScaleCode']).toBe(43);

    // ---- what a scanner's reading stands for ----------------------------------------------
    const scan = (code: string, headers: Headers = auth) => call('GET', `/catalogue/scan?code=${encodeURIComponent(code)}`, undefined, headers);
    const reading = async (code: string, headers: Headers = auth) => {
      const r = await scan(code, headers);
      return [r.status, r.json['how'], (r.json['product'] as Json | undefined)?.['name'], r.json['quantity'], r.json['price']];
    };
    // A barcode an item holds: the maker's, or the shop's own.
    expect(await reading('8901030895470')).toEqual([200, 'barcode', 'Bath Soap 100 g', 1, 30]);
    expect(await reading('0400000000015')).toEqual([200, 'barcode', 'Sugar', 1, 48]);
    // A quarter kilogram of dal as a scale prints it: 21, scale code 00042, verifier 7, weight 0250, check digit 9.
    expect(await reading('2100042702509')).toEqual([200, 'weighed', 'Toor Dal', 0.25, 45.5]);
    expect(await reading(' 2100042702509 ')).toEqual([200, 'weighed', 'Toor Dal', 0.25, 45.5]);
    expect(await reading('2100043610001')).toEqual([200, 'weighed', 'Sugar', 1, 48]);
    // The weight read as 0350 with a check digit that happens to fit: the verifier does not agree, and nothing is sold.
    expect(await refused(scan('2100042703506'))).toEqual([422, 'VERIFIER_MISMATCH']);
    // A scale code no item holds.
    const stranger = await scan('2100077601006');
    expect([stranger.status, stranger.json['code'], stranger.json['scaleCode']]).toEqual([404, 'SCALE_CODE_NOT_KNOWN', 77]);
    // A barcode an item holds comes first, also when it looks like one of the shop's weighed ones.
    await make({ name: 'Imported Sweet', tax_class: '18%', selling_price: 99, barcode: '2100077601006' });
    expect(await reading('2100077601006')).toEqual([200, 'barcode', 'Imported Sweet', 1, 99]);
    // Cloth is sold to the centimetre: 1.250 m is 1.25 m, and 1.255 m is not rounded to something else.
    expect(await reading('2100007312507')).toEqual([200, 'weighed', 'Cotton Cloth', 1.25, 150]);
    expect(await refused(scan('2100007212555'))).toEqual([422, 'QUANTITY_NOT_IN_UNIT']);
    // The SKU, as a label in Code 128 would carry it.
    expect(await reading('soap-100')).toEqual([200, 'sku', 'Bath Soap 100 g', 1, 30]);
    // ---- the QR code of one of the shop's own labels (ADR-022): the item's code and what else the label says ----
    const label = async (code: string, headers: Headers = auth) => {
      const r = await scan(code, headers);
      return [r.status, r.json['how'], (r.json['product'] as Json | undefined)?.['name'], r.json['quantity'], r.json['price'], r.json['priceNow']];
    };
    // A quarter kilogram of sugar at ₹48 a kilogram, by the number the shop gave it; two soaps, by SKU in any case.
    expect(await label('W1*0400000000015*Q0.25*P12.00')).toEqual([200, 'label', 'Sugar', 0.25, 12, 12]);
    expect(await label('W1*soap-100*Q2')).toEqual([200, 'label', 'Bath Soap 100 g', 2, 60, 60]);
    // The label says what the buyer was told; what it would cost today is told beside it.
    expect(await label('W1*0400000000015*Q0.25*P11.00')).toEqual([200, 'label', 'Sugar', 0.25, 11, 12]);
    // A batch and its dates are passed on as the label names them.
    const dated = await scan('W1*SOAP-100*BLot 42*E270131*D261230');
    expect([dated.status, dated.json['quantity'], dated.json['price'], dated.json['batchNo'], dated.json['expiryDate'], dated.json['packedOn']]).toEqual([200, 1, 30, 'Lot 42', '2027-01-31', '2026-12-30']);
    // Without them the answer does not make any up.
    expect(Object.keys((await scan('W1*SOAP-100*Q2')).json).sort()).toEqual(['code', 'how', 'price', 'priceNow', 'product', 'quantity']);
    // Half a soap is not sold; a label of nobody's item, and one that does not hold together, are said plainly.
    expect(await refused(scan('W1*SOAP-100*Q0.5'))).toEqual([422, 'QUANTITY_NOT_IN_UNIT']);
    const nobody = await scan('W1*NOPE-1*Q1');
    expect([nobody.status, nobody.json['code'], nobody.json['item']]).toEqual([404, 'CODE_NOT_KNOWN', 'NOPE-1']);
    expect(await refused(scan('W1*SOAP-100*Q1.2345'))).toEqual([422, 'LABEL_NOT_READ']);
    expect(await refused(scan('W1*'))).toEqual([422, 'LABEL_NOT_READ']);
    expect(fields(await scan('W1*SOAP-100*B' + 'x'.repeat(200)))).toEqual([['code', 'CODE_NEEDED']]);
    expect(await label('W1*0400000000015*Q0.25*P12.00', mani)).toEqual([200, 'label', 'Sugar', 0.25, 12, 12]);
    // The search box finds the item a label names.
    const named = (await call('GET', `/catalogue/products?q=${encodeURIComponent('W1*0400000000015*Q0.25*P12.00')}`, undefined, auth)).json as unknown as Json[];
    expect(named.map((f) => f['name'])).toEqual(['Sugar']);
    expect(await refused(scan('8901030895487'))).toEqual([404, 'CODE_NOT_KNOWN']);
    expect(fields(await scan(''))).toEqual([['code', 'CODE_NEEDED']]);
    expect(fields(await scan('9'.repeat(65)))).toEqual([['code', 'CODE_NEEDED']]);
    // Anyone at the counter scans.
    expect(await reading('2100042702509', mani)).toEqual([200, 'weighed', 'Toor Dal', 0.25, 45.5]);
    // The search box of every screen finds the item a weighed barcode was printed for.
    const found = (await call('GET', '/catalogue/products?q=2100042702509', undefined, auth)).json as unknown as Json[];
    expect(found.map((f) => f['name'])).toEqual(['Toor Dal']);

    // ---- changing the scheme ---------------------------------------------------------------
    // A layout too short for a scale code in use is refused, and says which.
    expect((await scale(cloth, 99_999)).status).toBe(200);
    // With the largest code the layout holds taken, the next free one is the lowest one free.
    expect(((await scale(rope, 'next')).json['variant'] as Json)['scaleCode']).toBe(1);
    expect((await scale(rope, null)).status).toBe(200);
    const short = await setScheme({ weighedItemDigits: 4 });
    expect([short.status, short.json['code'], short.json['largestScaleCode']]).toEqual([409, 'SCALE_CODES_TOO_LONG', 99_999]);
    expect((await scale(cloth, 7)).status).toBe(200);
    // The barcode carries the price instead: ₹45.50 of dal is a quarter kilogram.
    expect((await setScheme({ weighedValue: 'price', weighedDecimals: 2 })).status).toBe(200);
    expect(await reading('2100042645509')).toEqual([200, 'weighed', 'Toor Dal', 0.25, 45.5]);
    // Another prefix for item numbers: the run goes on, and the numbers given before still find their items.
    expect((await setScheme({ itemPrefix: '29' })).status).toBe(200);
    const tin = await make({ name: 'Tin', tax_class: '18%', selling_price: 40 });
    expect((await give(tin)).json['barcodes']).toEqual(['2900000000087']);
    expect(await reading('0400000000015')).toEqual([200, 'barcode', 'Sugar', 1, 48]);
    expect(await reading('2900000000087')).toEqual([200, 'barcode', 'Tin', 1, 40]);
    // A catalogue copied from another shop brings that shop's numbers with it, typed in as any barcode is: 230 in a
    // row where this shop's run would go next. All are stepped over, and the run goes on after them.
    const checked = (body: string) => body + ((10 - ([...body].reverse().reduce((sum, d, i) => sum + Number(d) * (i % 2 === 0 ? 3 : 1), 0) % 10)) % 10);
    const copied = await call(
      'POST',
      '/catalogue/products/import',
      { mode: 'commit', rows: Array.from({ length: 230 }, (_, i) => ({ name: `Copied item ${i + 1}`, tax_class: '18%', selling_price: '10', barcode: checked(`29${String(9 + i).padStart(10, '0')}`) })) },
      auth,
    );
    expect([copied.status, copied.json['created']]).toEqual([200, 230]);
    const jar = await make({ name: 'Jar', tax_class: '18%', selling_price: 60 });
    expect((await give(jar)).json['barcodes']).toEqual([checked('290000000239')]);
    expect((await scheme()).json['itemsNumbered']).toBe(239);

    // ---- what the shop declares on every pack it makes up (WSO-044) ---------------------------------
    const declared = { packerName: 'Selvi Maligai', packerAddress: '12 Car Street, Madurai, Tamil Nadu 625001', careName: 'Selvi Maligai', careAddress: '', carePhone: '9876543210', careEmail: 'care@example.com' };
    const declare = (value: unknown, headers: Headers = auth) => call('PUT', '/settings/labels.pack_declarations', { value }, headers);
    // Nothing is declared until the owner says it; staff read it, since a label is drawn with it, and do not set it.
    expect((await call('GET', '/settings', undefined, mani)).json['labels.pack_declarations']).toBeNull();
    expect((await declare(declared, mani)).status).toBe(403);
    // An address without its PIN code, a telephone number that is none, a part left out: each is refused whole.
    for (const wrong of [{ ...declared, packerAddress: '12 Car Street, Madurai' }, { ...declared, carePhone: 'phone' }, { ...declared, careEmail: 'care' }, { packerName: 'Selvi Maligai' }, 'Selvi Maligai', null]) {
      expect(await refused(declare(wrong)), JSON.stringify(wrong)).toEqual([400, 'INVALID_SETTING']);
    }
    expect((await call('GET', '/settings', undefined, auth)).json['labels.pack_declarations']).toBeNull();
    // What is stored is what was checked: spaces tidied, and nothing that was sent beside it.
    expect((await declare({ ...declared, packerName: '  Selvi   Maligai ', note: 'x'.repeat(5000) })).json).toEqual({ key: 'labels.pack_declarations', value: declared });
    expect((await call('GET', '/settings', undefined, mani)).json['labels.pack_declarations']).toEqual(declared);

    // ---- another shop ---------------------------------------------------------------------------
    const other = await signIn(`9${alt}2`);
    const otherAuth = { authorization: `Bearer ${other.token}` };
    expect((await call('POST', '/organisations', { legalName: 'Kumar Stores', tradeName: 'Kumar Stores', gstScheme: 'unregistered', ownerName: 'Kumar' }, otherAuth)).status).toBe(201);
    // It sees nothing of the first one, and its own run starts at one: the numbers mean something in one shop only.
    expect(await refused(scan('0400000000015', otherAuth))).toEqual([404, 'CODE_NOT_KNOWN']);
    expect(await refused(scan('2100042702509', otherAuth))).toEqual([404, 'CODE_NOT_KNOWN']);
    expect((await scheme(otherAuth)).json['itemsNumbered']).toBe(0);
    const theirs = await make({ name: 'Salt', tax_class: 'NIL', selling_price: 20 }, otherAuth);
    expect((await give(theirs, otherAuth)).json['barcodes']).toEqual(['0400000000015']);
    // The same label text means the other shop's own item there: a label, like a number, is one shop's.
    expect(await label('W1*0400000000015*Q2', otherAuth)).toEqual([200, 'label', 'Salt', 2, 40, 40]);

    // ---- what the database refuses whoever writes it ------------------------------------------------
    const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
    try {
      const inOrg = <T>(run: Parameters<typeof withTenant<T>>[2]) => withTenant(handle.db, { orgId }, run);
      await expect(inOrg((tx) => tx.execute(sql`UPDATE catalogue.barcode_scheme SET item_prefix = '89'`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE catalogue.barcode_scheme SET item_prefix = '890'`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE catalogue.barcode_scheme SET weighed_prefix = item_prefix`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE catalogue.barcode_scheme SET weighed_prefix = '04'`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE catalogue.barcode_scheme SET weighed_item_digits = 6`))).rejects.toThrow();
      // A weight keeps three decimals at most; a price, which the scheme does not carry just now, two.
      await expect(inOrg((tx) => tx.execute(sql`UPDATE catalogue.barcode_scheme SET weighed_decimals = 4`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE catalogue.barcode_scheme SET weighed_value = 'price'`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE catalogue.barcode_scheme SET weighed_value = 'volume'`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE catalogue.barcode_scheme SET next_item_number = 0`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`DELETE FROM catalogue.barcode_scheme`))).rejects.toThrow();
      // One scale code, one item.
      await expect(inOrg((tx) => tx.execute(sql`UPDATE catalogue.variant SET scale_code = 42 WHERE product_id = ${cloth}`))).rejects.toThrow();
      await expect(inOrg((tx) => tx.execute(sql`UPDATE catalogue.variant SET scale_code = 1000000 WHERE product_id = ${cloth}`))).rejects.toThrow();
      // The other shop's row is out of reach.
      const seen = await inOrg((tx) => tx.execute(sql`SELECT count(*)::int AS n FROM catalogue.barcode_scheme`));
      expect(seen.rows).toEqual([{ n: 1 }]);
      // Every number given and every change of the scheme is in the audit trail.
      const trail = await inOrg((tx) => tx.select({ entity: auditLog.entity, action: auditLog.action }).from(auditLog));
      const times = (entity: string, action: string) => trail.filter((t) => t.entity === entity && t.action === action).length;
      expect([times('product', 'barcode'), times('barcode_scheme', 'update')]).toEqual([8, 3]);
      // Dal 42, sugar the next, rope and wire the next and taken away again, cloth 7, taken away, 7 again, 99999, rope the lowest free and taken away, cloth back to 7.
      expect(times('product', 'scale_code')).toBe(13);
    } finally {
      await handle.close();
    }
  }, 120_000);

  it('shows what an item cost to the owner, the manager and the accountant, and to no one else, on any road (AC-INV-020, OD-034)', async () => {
    const alt = String((Number(suffix) + 3) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    const created = await call('POST', '/organisations', { legalName: 'Murugan Stores', tradeName: 'Murugan Stores', gstScheme: 'unregistered', ownerName: 'Murugan' }, auth);
    const orgId = (created.json['organisation'] as Json)['id'] as string;
    const main = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0])['id'] as string;
    const anna = (await call('POST', '/branches', { name: 'Anna Nagar' }, auth)).json['id'] as string;
    // A cost that is no other number in the shop: 37.43 a packet. Stock past nothing yet, a batch near its date, a transfer and a count that found one packet less.
    const milk = await call('POST', '/catalogue/products', { name: 'Milk 500 ml', tax_class: 'NIL', selling_price: 60, cost_price: 37.43, track_batches: true, barcode: '8901030895494' }, auth);
    const [milkId, milkVariant] = [milk.json['id'] as string, (milk.json['variant'] as Json)['id'] as string];
    const adjust = (body: Json) => call('POST', '/inventory/adjustments', { branchId: main, variantId: milkVariant, ...body }, auth);
    expect((await adjust({ reason: 'opening', quantity: 9, costPrice: 37.43, batch: { batchNo: 'M1', expiryDate: addDays(todayInIndia(), 5) } })).status).toBe(201);
    const batchId = (((await call('GET', `/inventory/batches?variantId=${milkVariant}&branchId=${main}`, undefined, auth)).json['batches'] as Json[])[0])['batchId'] as string;
    const sent = await call('POST', '/inventory/transfers', { fromBranchId: main, toBranchId: anna, lines: [{ variantId: milkVariant, qty: 2, batchId }] }, auth);
    expect(sent.status).toBe(201);
    const count = await call('POST', '/inventory/counts', { branchId: main }, auth);
    const countId = count.json['id'] as string;
    expect((await call('PUT', `/inventory/counts/${countId}/lines`, { variantId: milkVariant, batchId, countedQty: 6 }, auth)).status).toBe(200);

    // Every GET road of the two controllers, read from their source: a new one has to be given its address here.
    const address: Record<string, string> = {
      units: '', 'tax-classes': '', categories: '', products: '?q=Milk', 'barcode-scheme': '', scan: '?code=8901030895494', 'products/:id': milkId,
      levels: `?branchId=${main}`, movements: `?variantId=${milkVariant}&branchId=${main}`, batches: `?variantId=${milkVariant}&branchId=${main}`, expiry: `?branchId=${main}`,
      'low-stock': `?branchId=${main}`, exceptions: `?branchId=${main}`, counts: `?branchId=${main}`, 'counts/:id': countId, transfers: `?branchId=${main}`,
      'transfers/destinations': `?fromBranchId=${main}`, 'transfers/:id': sent.json['id'] as string,
    };
    const { readFileSync } = await import('node:fs');
    const roads = ['catalogue', 'inventory'].flatMap((name) =>
      [...readFileSync(`${__dirname}/${name}/${name}.controller.ts`, 'utf8').matchAll(/@Get\('([^']+)'\)/g)].map(([, road]) => {
        expect(Object.keys(address), `an address for GET ${name}/${road}`).toContain(road);
        return `/${name}/${road.includes(':id') ? road.replace(':id', address[road]) : road + address[road]}`;
      }),
    );
    /** The names under which an answer holds an amount at cost that is not null. */
    const costsIn = (node: unknown, out = new Set<string>()): Set<string> => {
      if (Array.isArray(node)) for (const n of node) costsIn(n, out);
      else if (node && typeof node === 'object')
        for (const [key, part] of Object.entries(node)) {
          if (/cost|^value|^unvalued/i.test(key) && part !== null) out.add(key);
          costsIn(part, out);
        }
      return out;
    };
    const seen = async (headers: Record<string, string>) => {
      const names = new Set<string>();
      let answered = 0;
      let text = '';
      for (const road of roads) {
        const answer = await call('GET', road, undefined, headers);
        expect([200, 403], road).toContain(answer.status);
        if (answer.status === 200) answered++;
        costsIn(answer.json, names);
        text += JSON.stringify(answer.json);
      }
      // 37.43 itself, two packets, seven and nine of them: what a cost could be worked back from. Not a time of day: 21:35:37.431Z holds 37.43 too.
      return { names: [...names].sort(), figures: ['37.43', '74.86', '262.01', '336.87'].filter((f) => new RegExp(`(?<!\\d:)${f.replace('.', '\\.')}`).test(text)), answered };
    };
    const as = async (role: string, n: number) => {
      expect((await call('POST', '/users', { name: role, phone: `9${alt}${n}`, role }, auth)).status).toBe(201);
      return { authorization: `Bearer ${(await signIn(`9${alt}${n}`)).token}`, 'x-org-id': orgId };
    };
    const all = ['costPrice', 'unvalued', 'value', 'valueLess', 'valueMore'];
    for (const headers of [auth, await as('manager', 1), await as('accountant', 2)]) {
      const sees = await seen(headers);
      expect(sees.names).toEqual(all);
      expect(sees.figures).toContain('37.43');
    }
    for (const headers of [await as('cashier', 3), await as('staff', 4)]) {
      const sees = await seen(headers);
      expect([sees.names, sees.figures]).toEqual([[], []]);
      // They are not shut out: stock, dates and transfers are theirs to see, without the cost.
      expect(sees.answered).toBeGreaterThan(14);
      expect((await call('GET', `/catalogue/products/${milkId}`, undefined, headers)).json['variant']).toMatchObject({ sellingPrice: 60, costPrice: null });
      expect((await call('GET', '/purchases/bills', undefined, headers)).status).toBe(403);
      // Nor does an answer to what they may do carry one.
      const written = await call('PUT', `/inventory/counts/${countId}/lines`, { variantId: milkVariant, batchId, countedQty: 5 }, headers);
      expect([written.status, [...costsIn(written.json)]]).toEqual([200, []]);
    }
  }, 120_000);

  it('tells a counter whose bills it writes and what has changed in the items, and nobody else (ADR-026, WSO-052)', async () => {
    const alt = String((Number(suffix) + 7) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    const orgId = ((await call('POST', '/organisations', { legalName: 'Kannan Stores', tradeName: 'Kannan Stores', gstScheme: 'unregistered', ownerName: 'Kannan' }, auth)).json['organisation'] as Json)['id'] as string;
    const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]);
    // Two letters at most: more would not fit a bill number (ISS-056).
    const tooLong = await call('POST', '/terminals', { branchId: branch['id'], code: 'K12', name: 'Front' }, auth);
    expect([tooLong.status, (tooLong.json['errors'] as Json[])[0]['field']]).toEqual([400, 'code']);
    const created = await call('POST', '/terminals', { branchId: branch['id'], code: 'K1', name: 'Front' }, auth);
    const registered = await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' });
    const device = { authorization: `Device ${registered.json['deviceToken']}` };

    // For devices only.
    for (const [method, url] of [['POST', '/counter/hello'], ['GET', '/counter/items']] as const) {
      expect((await call(method, url)).status, url).toBe(401);
      expect((await call(method, url, undefined, auth)).status, url).toBe(403);
    }

    // Who the shop is, and what it still has to fill in.
    const first = await call('POST', '/counter/hello', { appVersion: '1.2.3' }, device);
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ branchCode: branch['invoicePrefix'], counterCode: 'K1', gaps: ['ADDRESS'], shop: { name: 'Kannan Stores', state: 'Tamil Nadu', stateCode: '33', taxMode: 'unregistered', gstin: null } });
    expect(await call('PATCH', `/branches/${branch['id']}`, { address: { line1: '4, Car Street', line2: 'Near the temple', city: 'Karur', pincode: '639001' }, fssaiNumber: '10012345678901' }, auth)).toMatchObject({ status: 200 });
    const hello = await call('POST', '/counter/hello', {}, device);
    expect(hello.json).toMatchObject({ gaps: [], shop: { address: '4, Car Street, Near the temple, Karur 639001', fssai: '10012345678901' } });
    // Discounts: none until the owner allows them, and then no more than that.
    expect(hello.json['discountPercent']).toBe(0);
    for (const wrong of [91, -1, 5.5, '10', null]) expect((await call('PUT', '/settings/bills.discount_percent', { value: wrong }, auth)).status, String(wrong)).toBe(400);
    expect((await call('PUT', '/settings/bills.discount_percent', { value: 15 }, auth)).status).toBe(200);
    expect((await call('PUT', '/settings/bills.discount_percent', { value: 90 }, device)).status).toBe(403);
    expect((await call('POST', '/counter/hello', {}, device)).json['discountPercent']).toBe(15);
    // Who may stand here: with a PIN, at work, at this branch. The hash is one, and never the PIN.
    expect(hello.json).toMatchObject({ people: [], lockMinutes: 10 });
    const invite = async (n: number, body: Json) => (await call('POST', '/users', { phone: `6${String((Number(suffix) + 37) % 100_000_000).padStart(8, '0')}${n}`, ...body }, auth)).json['membershipId'] as string;
    const [ravi, meena] = [await invite(1, { name: 'Ravi', role: 'cashier' }), await invite(2, { name: 'Meena', role: 'manager' })];
    expect((await call('POST', `/users/${ravi}/pin`, { pin: '2580' }, auth)).status).toBe(200);
    const people = async () => (await call('POST', '/counter/hello', {}, device)).json['people'] as Json[];
    expect(await people()).toEqual([{ id: ravi, name: 'Ravi', role: 'cashier', pin: expect.stringMatching(/^scrypt\$16384\$8\$1\$/) }]);
    expect((await call('POST', `/users/${meena}/pin`, { pin: '730915' }, auth)).status).toBe(200);
    expect((await people()).map((p) => p['name'])).toEqual(['Meena', 'Ravi']);
    // Whoever works only at another branch does not stand here.
    const elsewhere = await call('POST', '/branches', { name: 'Theni', address: { line1: '1, Market Road', city: 'Theni', pincode: '625531' } }, auth);
    expect(elsewhere.status, JSON.stringify(elsewhere.json)).toBe(201);
    const devi = await invite(3, { name: 'Devi', role: 'cashier', branchScope: [elsewhere.json['id']] });
    expect((await call('POST', `/users/${devi}/pin`, { pin: '9051' }, auth)).status).toBe(200);
    expect((await people()).map((p) => p['name'])).toEqual(['Meena', 'Ravi']);
    await call('PATCH', `/users/${ravi}`, { status: 'suspended' }, auth);
    expect((await people()).map((p) => p['name'])).toEqual(['Meena']);
    for (const wrong of [0, 121, 1.5, '5', null]) expect((await call('PUT', '/settings/counter.lock_minutes', { value: wrong }, auth)).status, String(wrong)).toBe(400);
    expect((await call('PUT', '/settings/counter.lock_minutes', { value: 3 }, auth)).status).toBe(200);
    expect((await call('PUT', '/settings/counter.shift_required', { value: 'yes' }, auth)).status).toBe(400);
    expect((await call('PUT', '/settings/counter.shift_required', { value: true }, auth)).status).toBe(200);
    expect((await call('POST', '/counter/hello', {}, device)).json['shiftRequired']).toBe(true);
    expect((await call('POST', '/counter/hello', {}, device)).json['lockMinutes']).toBe(3);
    // Rates come with their days, the closed ones too: a counter without a line changes over by itself.
    expect((hello.json['rates'] as Json[]).filter((r) => ['GST5', 'GST12'].includes(r['taxClassCode'] as string))).toMatchObject([{ ratePercent: 12, effectiveTo: '2025-09-21' }, { ratePercent: 5, cessPercent: 0, effectiveTo: null }]);
    expect((await call('GET', '/terminals', undefined, auth)).json as unknown as Json[]).toMatchObject([{ appVersion: '1.2.3', lastSyncAt: expect.any(String) }]);

    interface Page { whole: boolean; items: Array<Json & { variantId: string; name: string }>; gone: string[]; after: string | null; bookmark: string }
    const page = async (query: Record<string, string> = {}, headers = device) => {
      const answer = await call('GET', `/counter/items?${new URLSearchParams(query)}`, undefined, headers);
      expect(answer.status).toBe(200);
      expect(JSON.stringify(answer.json)).not.toMatch(/cost/i);
      return answer.json as unknown as Page;
    };
    /** What changed since a bookmark. Something else at work on this database may bring an item again; it never leaves one out. */
    const names = async (since: string) => (await page({ since })).items.map((i) => i.name).sort();
    const add = async (body: Json) => {
      const made = await call('POST', '/catalogue/products', { tax_class: 'GST5', ...body }, auth);
      expect(made.status).toBe(201);
      return made.json['id'] as string;
    };
    const soap = await add({ name: 'Soap', selling_price: 35.5, mrp: 40, cost_price: 21.07, barcode: '8901030895494', hsn_code: '3401' });
    const rice = await add({ name: 'Rice', name_ta: 'அரிசி', selling_price: 62, unit: 'KG', tax_class: 'NIL' });
    const all = await page();
    expect(all).toMatchObject({ whole: true, gone: [], after: null });
    expect([...all.items].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { variantId: expect.any(String), name: 'Rice', nameTa: 'அரிசி', hsnCode: null, unit: 'KG', pricePaise: 6200, mrpPaise: null, taxClass: 'NIL', barcodes: [] },
      { variantId: expect.any(String), name: 'Soap', nameTa: null, hsnCode: '3401', unit: 'PCS', pricePaise: 3550, mrpPaise: 4000, taxClass: 'GST5', barcodes: ['8901030895494'] },
    ]);

    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    try {
      const sqlAs = async (text: string, values: unknown[]) => {
        await owner.query('SELECT set_config($1, $2, false)', ['app.org_id', orgId]);
        return owner.query(text, values);
      };
      // Each kind of change brings its item and no other; a new cost brings none.
      let mark = all.bookmark;
      const since = async () => {
        const now = (await page()).bookmark;
        const was = mark;
        mark = now;
        return names(was);
      };
      await expect.poll(since).toEqual([]);
      const patch = (id: string, body: Json) => call('PATCH', `/catalogue/products/${id}`, body, auth);
      for (const [id, body, name] of [[soap, { selling_price: 36 }, 'Soap'], [rice, { name_ta: 'பொன்னி அரிசி' }, 'Rice'], [soap, { tax_class: 'GST18' }, 'Soap'], [rice, { barcode: '8900000000012' }, 'Rice']] as const) {
        expect((await patch(id, body)).status, JSON.stringify(body)).toBe(200);
        expect(await since(), JSON.stringify(body)).toEqual([name]);
      }
      await expect.poll(since).toEqual([]);
      expect((await patch(soap, { cost_price: 22.5 })).status).toBe(200);
      expect(await since()).toEqual([]);

      // A change begun before the reading and ended after it is not lost.
      await owner.query('BEGIN');
      await sqlAs('UPDATE catalogue.variant SET selling_price = 64 WHERE product_id = $1', [rice]);
      const during = await page();
      expect(during.items.find((i) => i.name === 'Rice')).toMatchObject({ pricePaise: 6200 });
      // Another one begins and ends meanwhile.
      expect((await patch(soap, { selling_price: 37 })).status).toBe(200);
      await owner.query('COMMIT');
      const later = await page({ since: during.bookmark });
      expect(later.items.find((i) => i.name === 'Rice')).toMatchObject({ pricePaise: 6400 });
      expect(later.items.find((i) => i.name === 'Soap')).toMatchObject({ pricePaise: 3700 });

      // Gone, which a whole list shows by leaving it out.
      const soapVariant = later.items.find((i) => i.name === 'Soap')?.variantId;
      await sqlAs('UPDATE catalogue.product SET deleted_at = now() WHERE id = $1', [soap]);
      expect((await page({ since: later.bookmark })).gone).toEqual([soapVariant]);
      expect((await page()).items.map((i) => i.name)).toEqual(['Rice']);

      // More than a page.
      await sqlAs(`WITH p AS (INSERT INTO catalogue.product (org_id, name, tax_class_id, base_unit_id) SELECT $1, 'Item ' || n, (SELECT id FROM tax.tax_class WHERE code = 'GST5' AND org_id IS NULL), (SELECT id FROM catalogue.unit WHERE code = 'PCS' AND org_id IS NULL) FROM generate_series(1, 700) n RETURNING id, name)
        INSERT INTO catalogue.variant (org_id, product_id, sku, selling_price) SELECT $1, id, name, 10 FROM p`, [orgId]);
      const one = await page();
      const two = await page({ after: one.after as string });
      expect([one.items.length, two.items.length, two.after]).toEqual([500, 201, null]);
      expect(new Set([...one.items, ...two.items].map((i) => i.variantId)).size).toBe(701);

      // A bookmark from another database is worth nothing here.
      const elsewhere = await page({ since: `1.1-${one.bookmark.split('-')[1]}` });
      expect([elsewhere.whole, elsewhere.items.length]).toEqual([true, 500]);
      for (const nonsense of ['x', '1-2', "1.1-1' OR 1=1"]) expect((await page({ since: nonsense })).whole).toBe(true);
      expect((await call('GET', '/counter/items?after=1', undefined, device)).status).toBe(400);
    } finally {
      await owner.end();
    }

    // Another shop's counter sees none of it.
    const other = { authorization: `Bearer ${(await signIn(`9${alt}1`)).token}` };
    await call('POST', '/organisations', { legalName: 'Other', tradeName: 'Other', gstScheme: 'unregistered', ownerName: 'Other' }, other);
    const otherBranch = (((await call('GET', '/branches', undefined, other)).json['branches'] as Json[])[0])['id'];
    const otherCode = (await call('POST', '/terminals', { branchId: otherBranch, code: 'K1', name: 'Front' }, other)).json['registrationCode'];
    const otherDevice = { authorization: `Device ${(await call('POST', '/terminals/register', { code: otherCode, devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
    expect((await page({}, otherDevice)).items).toEqual([]);

    // Cut off, it learns nothing more.
    await call('POST', `/terminals/${(created.json['terminal'] as Json)['id']}/deactivate`, { reason: 'PC lost' }, auth);
    expect((await call('GET', '/counter/items', undefined, device)).status).toBe(401);
    expect((await call('POST', '/counter/hello', {}, device)).status).toBe(401);
  }, 60_000);

  it('takes a counter\'s bills once each with their stock, however often and however mixed they come, and keeps what it refuses (ADR-027, WSO-052)', async () => {
    const alt = String((Number(suffix) + 9) % 100_000_000).padStart(8, '0');
    /** A shop with one counter. */
    const shopOf = async (phone: string, name: string) => {
      const auth = { authorization: `Bearer ${(await signIn(phone)).token}` };
      const orgId = ((await call('POST', '/organisations', { legalName: name, tradeName: name, gstScheme: 'unregistered', ownerName: name }, auth)).json['organisation'] as Json)['id'] as string;
      const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
      const created = await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, auth);
      const device = { authorization: `Device ${(await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
      const item = async (body: Json) => (((await call('POST', '/catalogue/products', { tax_class: 'GST5', ...body }, auth)).json['variant'] as Json)['id'] as string);
      return { auth, orgId, branch, device, terminalId: (created.json['terminal'] as Json)['id'] as string, item };
    };
    const shop = await shopOf(`9${alt}0`, 'Bill Stores');
    const { auth, branch, device } = shop;
    const soap = await shop.item({ name: 'Soap', selling_price: 35.5 });
    const milk = await shop.item({ name: 'Milk', selling_price: 30, track_batches: true });
    const tea = await shop.item({ name: 'Tea', selling_price: 35.5 });
    const stock = (variantId: string, quantity: number, batch?: Json) => call('POST', '/inventory/adjustments', { branchId: branch.id, variantId, reason: 'opening', quantity, ...(batch ? { batch } : {}) }, auth);
    expect((await stock(soap, 10)).status).toBe(201);
    expect((await stock(milk, 3, { batchNo: 'LATE', expiryDate: addDays(todayInIndia(), 9) })).status).toBe(201);
    expect((await stock(milk, 2, { batchNo: 'SOON', expiryDate: addDays(todayInIndia(), 2) })).status).toBe(201);
    const onHand = async (variantId: string) => {
      const view = (await call('GET', `/inventory/batches?variantId=${variantId}&branchId=${branch.id}`, undefined, auth)).json;
      return [view['onHand'], ...(view['batches'] as Json[]).map((b) => `${b['batchNo']} ${b['onHand']}`), view['withoutBatch']];
    };

    let made = 0;
    const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    /** A bill as `CounterStore.commit` puts it into the outbox. */
    const billOf = (sold: Array<[string, number]>, over: { sequence?: number; prefix?: string; type?: BillType; price?: number } = {}) => {
      const id = `01${Array.from({ length: 24 }, () => LETTERS[Math.floor(Math.random() * 32)]).join('')}`;
      const type = over.type ?? 'S';
      const billDate = todayInIndia();
      const lines = sold.map(([variantId, qty]): BillLineInput => ({ variantId, name: 'As printed', nameTa: 'அச்சிட்டபடி', unit: 'PCS', hsnCode: null, qtyMilli: Math.round(qty * 1000), pricePaise: over.price ?? 3_550, mrpPaise: null, discountPaise: 0, ratePercent: 0, cessPercent: 0 }));
      const totals = billTotals(lines, true);
      const body = {
        id, number: billNumber(type, over.prefix ?? branch.invoicePrefix, 'K1', financialYear(billDate), over.sequence ?? ++made), type, billDate, createdAt: new Date().toISOString(), recipient: null,
        payments: [{ mode: 'cash', amountPaise: totals.grandPaise, tenderedPaise: totals.grandPaise + 1_000 }], shop: { name: 'Bill Stores', nameTa: null, address: 'x', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'unregistered', gstin: null, fssai: null, hsnDigits: 4, test: true }, ...totals,
      };
      return { key: `${id}:BillCreated:1`, type: 'BillCreated', body };
    };
    const send = async (messages: unknown[], headers = device) => {
      const answer = await call('POST', '/counter/messages', { messages }, headers);
      expect(answer.status, JSON.stringify(answer.json)).toBe(200);
      return (answer.json['answers'] as Array<{ key: string; status: string; reason?: string }>).map((a) => (a.reason ? `${a.status} ${a.reason}` : a.status));
    };
    // For counters only, and only what looks like messages.
    expect((await call('POST', '/counter/messages', { messages: [] })).status).toBe(401);
    expect((await call('POST', '/counter/messages', { messages: [] }, auth)).status).toBe(403);
    for (const wrong of [undefined, {}, { messages: 'x' }, { messages: [{}] }, { messages: [{ key: "a'b", type: 'x' }] }, { messages: Array(101).fill({ key: 'a', type: 'x' }) }]) expect((await call('POST', '/counter/messages', wrong, device)).status).toBe(400);

    // Two soaps on two lines, three milks: from the batch that expires first, then the next.
    const first = billOf([[soap, 1], [milk, 3], [soap, 1]]);
    const [anbu, bala] = ['Anbu', 'Bala'].map((name) => ({ id: randomUUID(), name }));
    Object.assign(first.body, { by: anbu, approvedBy: bala });
    expect(await send([first])).toEqual(['applied']);
    expect([await onHand(soap), await onHand(milk)]).toEqual([[8, 8], [2, 'LATE 2', 0]]);
    const ledger = (await call('GET', `/inventory/movements?variantId=${milk}&branchId=${branch.id}`, undefined, auth)).json as unknown as Json[];
    expect(ledger.filter((m) => m['reason'] === 'sale').map((m) => [m['batchNo'], m['qtyDelta'], m['refType']]).sort()).toEqual([['LATE', -1, 'bill'], ['SOON', -2, 'bill']]);

    // A closed shift: once, as it was counted, with its bill known by it, and to nobody who may not see a day's takings.
    const shiftId = `01${Array.from({ length: 24 }, () => LETTERS[Math.floor(Math.random() * 32)]).join('')}`;
    const inShift = billOf([[tea, 1]]);
    Object.assign(inShift.body, { shiftId });
    const moment = new Date().toISOString();
    const shiftOf = (over: Json = {}) => ({
      key: `${shiftId}:ShiftClosed:1`, type: 'ShiftClosed',
      body: { id: shiftId, openedAt: moment, openedBy: anbu, openingPaise: 50_000, moves: [{ at: moment, by: anbu, amountPaise: -60_000, reason: 'To the bank' }], closedAt: moment, closedBy: bala, bills: 1, salesPaise: inShift.body.grandPaise, byMode: [{ mode: 'cash', amountPaise: inShift.body.grandPaise, unverifiedPaise: 0 }], expectedPaise: inShift.body.grandPaise - 10_000, countedPaise: 100, firstCountPaise: 0, reason: 'Counted twice', ...over },
    });
    // What does not add up, has a difference without a reason, or is no shift is kept as refused under another key.
    const other = (over: Json) => { const id = `01${Array.from({ length: 24 }, () => LETTERS[Math.floor(Math.random() * 32)]).join('')}`; return { ...shiftOf({ ...over, id }), key: `${id}:ShiftClosed:1` }; };
    expect(await send([inShift, shiftOf(), shiftOf()])).toEqual(['applied', 'applied', 'duplicate']);
    const wrongShifts = [other({ expectedPaise: 5 }), other({ reason: null }), other({ salesPaise: 1 }), other({ countedPaise: -1 }), other({ moves: [{ at: moment, by: null, amountPaise: 0, reason: 'x' }] }), other({ closedAt: 'today' })];
    expect(await send(wrongShifts)).toEqual(['refused SUM', 'refused SUM', 'refused SUM', 'refused SHAPE', 'refused SHAPE', 'refused SHAPE']);
    const shifts = await call('GET', `/sales/shifts?branchId=${branch.id}`, undefined, auth);
    expect(shifts.json).toMatchObject({ outside: { bills: 1, cash: first.body.grandPaise / 100 } });
    expect(shifts.json['shifts']).toMatchObject([{ counter: 'K1', openedBy: 'Anbu', closedBy: 'Bala', bills: 1, arrived: 1, opening: 500, cashSales: inShift.body.grandPaise / 100, expected: inShift.body.grandPaise / 100 - 100, counted: 1, firstCount: 0, reason: 'Counted twice', moves: [{ by: 'Anbu', amount: -600, reason: 'To the bank' }] }]);
    expect((await call('GET', `/sales/shifts?branchId=${branch.id}&day=${addDays(todayInIndia(), -1)}`, undefined, auth)).json['shifts']).toEqual([]);
    expect((await call('GET', '/sales/shifts?day=x', undefined, auth)).status).toBe(400);
    expect((await call('GET', '/sales/shifts')).status).toBe(401);
    expect((await call('GET', '/sales/shifts', undefined, device)).status).toBe(403);
    // The counter asks whether its last message is here, a bill or a shift.
    const holds = async (lastBill: string) => (await call('POST', '/counter/hello', { lastBill }, device)).json['hasLast'];
    expect([await holds(shiftId), await holds(inShift.body.id), await holds(`01${'0'.repeat(24)}`)]).toEqual([true, true, false]);

    // The answer was lost: again, five times at the same moment, and among new ones. The stock goes down once.
    const second = billOf([[soap, 3]]);
    // A person who is none: the bill is one all the same.
    Object.assign(second.body, { by: { id: "1' OR '1", name: 'x' }, approvedBy: 'Bala' });
    const together = (await Promise.all(Array.from({ length: 5 }, () => send([first, second])))).flat();
    expect(together.filter((a) => a === 'applied')).toHaveLength(1);
    expect(together.filter((a) => a === 'duplicate')).toHaveLength(9);
    expect((await onHand(soap))[0]).toBe(5);

    // More than there is: the goods are gone all the same, also where the shop blocks entries below zero.
    expect((await call('PUT', '/settings/inventory.negative_stock', { value: 'block' }, auth)).status).toBe(200);
    expect(await send([billOf([[soap, 7], [milk, 4]])])).toEqual(['applied']);
    expect([(await onHand(soap))[0], await onHand(milk)]).toEqual([-2, [-2, -2]]);

    // Something of ours breaks in the middle of one: it gets no answer and leaves no trace, the next is taken, and it is taken when it comes again.
    const { InventoryService } = await import('./inventory/inventory.service');
    const [breaks, after] = [billOf([[soap, 1]]), billOf([[soap, 1]])];
    const broken = vi.spyOn(app.get(InventoryService), 'post').mockRejectedValueOnce(new Error('the disk is full'));
    expect(await send([breaks, after])).toEqual(['applied']);
    broken.mockRestore();
    expect((await onHand(soap))[0]).toBe(-3);
    expect(await send([breaks, after])).toEqual(['applied', 'duplicate']);
    expect((await onHand(soap))[0]).toBe(-4);

    // What is refused is refused for its own reason, kept, told the same again, and holds up none of the others.
    const stranger = await shopOf(`9${alt}1`, 'Other Stores');
    const theirs = await stranger.item({ name: 'Theirs', selling_price: 10 });
    const damaged = billOf([[soap, 1]]);
    damaged.body.grandPaise += 100;
    const unpaid = billOf([[soap, 1]]);
    unpaid.body.payments[0].amountPaise -= 100;
    const odd = billOf([[soap, 1]]);
    odd.body.createdAt = 'Fri, 01 Jan 2027 10:00:00 GMT (by hand)';
    expect(await send([odd])).toEqual(['refused SHAPE']);
    const zero = billOf([[soap, 1]]);
    zero.body.lines[0].name = 'a\u0000b\ud800';
    const copied = billOf([[soap, 1]], { sequence: 1 });
    const mixed = [billOf([[soap, 1]]), damaged, unpaid, zero, copied, billOf([[soap, 1]], { prefix: 'ZZZ' }), billOf([[theirs, 1]]), { key: 'x:Other:1', type: 'Other', body: null }, { ...billOf([[soap, 1]]), key: 'not:its:key' }, billOf([[soap, 1]])];
    const said = ['applied', 'refused SUM', 'refused SUM', 'refused SHAPE', 'refused NUMBER_IN_USE', 'refused NUMBER', 'refused ITEM', 'refused SHAPE', 'refused SHAPE', 'applied'];
    expect(await send(mixed)).toEqual(said);
    expect(await send(mixed)).toEqual(said.map((a) => (a === 'applied' ? 'duplicate' : a)));
    expect((await onHand(soap))[0]).toBe(-6);

    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    try {
      // This login may see every shop's rows: each question names the shop.
      const rows = async (text: string) => (await owner.query(text, [shop.orgId])).rows;
      expect(await rows(`SELECT number, grand_total, shop->>'name' AS shop, (SELECT count(*)::int FROM sales.bill_line l WHERE l.bill_id = b.id) AS lines, (SELECT sum(tendered) FROM sales.bill_payment p WHERE p.bill_id = b.id) AS tendered FROM sales.bill b WHERE org_id = $1 ORDER BY sequence LIMIT 1`)).toEqual([
        { number: first.body.number, grand_total: '178.00', shop: 'Bill Stores', lines: 3, tendered: '188.00' },
      ]);
      expect(await rows(`SELECT count(*)::int AS n FROM sales.bill WHERE org_id = $1`)).toEqual([{ n: 8 }]);
      expect(await rows(`SELECT count(*)::int AS n FROM sales.bill WHERE org_id = $1 AND made_by IS NOT NULL`)).toEqual([{ n: 1 }]);
      expect(await rows(`SELECT count(*)::int AS n FROM core.audit_log WHERE org_id = $1 AND action = 'bill_approved'`)).toEqual([{ n: 1 }]);
      expect(await rows(`SELECT count(*)::int AS n, count(body)::int AS kept FROM sales.counter_message WHERE org_id = $1 AND status = 'refused'`)).toEqual([{ n: 15, kept: 15 }]);
      // Whole: it may be the only copy.
      const [{ body }] = await rows(`SELECT body FROM sales.counter_message WHERE org_id = $1 AND key = '${damaged.key}'`);
      expect(body).toEqual(JSON.parse(JSON.stringify(damaged.body)));
      expect(await rows(`SELECT count(*)::int AS n FROM core.audit_log WHERE org_id = $1 AND action = 'message_refused'`)).toEqual([{ n: 15 }]);
      expect(await rows(`SELECT count(*)::int AS n FROM core.audit_log WHERE org_id = $1 AND action = 'cash_differs'`)).toEqual([{ n: 1 }]);
      // The database itself keeps no bill without its lines.
      await owner.query('BEGIN');
      await owner.query(`INSERT INTO sales.bill SELECT org_id, uuidv7(), branch_id, terminal_id, doc_type, 'STST1/27/999999', financial_year, 999999, bill_date, taxable_value, cgst, sgst, cess, round_off, grand_total, shop, recipient, made_at, now() FROM sales.bill WHERE org_id = $1 LIMIT 1`, [shop.orgId]);
      await expect(owner.query('COMMIT')).rejects.toThrow(/does not add up/);

      // The demo is over: a bill that was made is still taken.
      await shiftActiveSubscription(shop.orgId, -48, -24);
      expect((await call('POST', '/catalogue/products', { name: 'New', selling_price: 1, tax_class: 'GST5' }, auth)).json['code']).toBe('ACCOUNT_READ_ONLY');
      expect(await send([billOf([[soap, 1]])])).toEqual(['applied']);
    } finally {
      await owner.end();
    }

    // What the owner reads: the day's sums over all its bills, each bill in its own words, and what was not taken.
    interface Day { totals: { bills: number; grandTotal: number; taxableValue: number; byMode: Json[] } | null; bills: Array<Json & { id: string; number: string }>; before: string | null; counters: Json[]; refused: Json[] }
    const read = async (query: string, headers: Record<string, string> = auth) => {
      const answer = await call('GET', `/sales/bills${query}`, undefined, headers);
      return { status: answer.status, day: answer.json as unknown as Day };
    };
    const { day } = await read(`?branchId=${branch.id}`);
    // 5, 3, 11, 1, 1, 1, 1, 1 and 1 pieces at 35.50 (one in a shift), each bill rounded to the rupee.
    const sums = [5, 3, 11, 1, 1, 1, 1, 1, 1].map((n) => Math.round(n * 35.5));
    expect(day.totals).toEqual({ bills: 9, taxableValue: 25 * 35.5, tax: 0, cess: 0, grandTotal: sums.reduce((a, b) => a + b), byMode: [{ mode: 'cash', amount: sums.reduce((a, b) => a + b), unverified: 0 }], returned: { notes: 0, amount: 0, taxableValue: 0, tax: 0, cess: 0 } });
    expect(day.bills).toHaveLength(9);
    expect(day.bills.find((b) => b.number === first.body.number)).toMatchObject({ items: 3, grandTotal: 178, modes: ['cash'], counter: 'K1', buyer: null, test: true });
    expect(day.counters).toMatchObject([{ code: 'K1', name: 'Front' }]);
    expect(day.refused).toHaveLength(15);
    expect(day.refused.find((x) => x['key'] === damaged.key)).toMatchObject({ reason: 'SUM', counter: 'K1', number: damaged.body.number, grandTotal: damaged.body.grandPaise / 100 });
    expect((await read('?day=2020-01-01')).day).toMatchObject({ totals: { bills: 0, grandTotal: 0, byMode: [] }, bills: [] });
    expect((await read(`?number=${encodeURIComponent('/000001'.toLowerCase())}`)).day).toMatchObject({ totals: null, bills: [{ number: first.body.number }] });
    for (const wrong of ['?day=2027-02-30', '?day=x', '?number=%25', '?branchId=1', '?before=1']) expect((await read(wrong)).status, wrong).toBe(400);
    const one = await call('GET', `/sales/bills/${day.bills.find((b) => b.number === first.body.number)?.id}`, undefined, auth);
    expect(one.json).toMatchObject({ by: 'Anbu', approvedBy: 'Bala' });
    expect(one.json).toMatchObject({
      number: first.body.number, docType: 'S', grandTotal: 178, roundOff: 0.5, shop: { name: 'Bill Stores', state: 'Tamil Nadu' }, recipient: null, payments: [{ mode: 'cash', amount: 178, tendered: 188, unverified: false }],
      lines: [{ name: 'As printed', nameTa: 'அச்சிட்டபடி', qty: 1, unitPrice: 35.5, lineTotal: 35.5 }, { qty: 3, lineTotal: 106.5 }, { qty: 1 }],
    });
    // Not for a cashier, a counter, another shop, or a manager of another branch.
    const person = async (role: string, n: number, branchIds?: string[]) => {
      expect((await call('POST', '/users', { name: role, phone: `9${alt}${n}`, role, ...(branchIds ? { branchScope: branchIds } : {}) }, auth)).status).toBe(201);
      return { authorization: `Bearer ${(await signIn(`9${alt}${n}`)).token}`, 'x-org-id': shop.orgId };
    };
    await shiftActiveSubscription(shop.orgId, 48, 72);
    const second2 = (await call('POST', '/branches', { name: 'Anna Nagar' }, auth)).json['id'] as string;
    const cashier = await person('cashier', 3);
    expect((await read('', cashier)).status).toBe(403);
    expect((await call('GET', '/sales/shifts', undefined, cashier)).status).toBe(403);
    expect((await read('', device)).status).toBe(403);
    expect((await read('', await person('accountant', 4))).day.bills).toHaveLength(9);
    const elsewhere = await person('manager', 5, [second2]);
    expect((await read('', elsewhere)).day).toMatchObject({ totals: { bills: 0 }, bills: [], counters: [], refused: [] });
    expect((await read(`?branchId=${branch.id}`, elsewhere)).status).toBe(403);
    for (const headers of [elsewhere, stranger.auth]) expect((await call('GET', '/sales/shifts', undefined, headers)).json).toMatchObject({ shifts: [], outside: { bills: 0, cash: 0 } });
    expect((await call('GET', `/sales/shifts?branchId=${branch.id}`, undefined, elsewhere)).status).toBe(403);
    for (const headers of [elsewhere, stranger.auth]) expect((await call('GET', `/sales/bills/${day.bills[0].id}`, undefined, headers)).status).toBe(404);

    // A busy day: the list comes in pages, the sums are of all of it.
    const busy = Array.from({ length: 130 }, (_, i) => billOf([[theirs, 1]], { prefix: stranger.branch.invoicePrefix, sequence: i + 1, price: 1_000 }));
    for (let i = 0; i < 130; i += 65) expect(new Set(await send(busy.slice(i, i + 65), stranger.device))).toEqual(new Set(['applied']));
    const page1 = (await read('', stranger.auth)).day;
    const page2 = (await read(`?before=${page1.before}`, stranger.auth)).day;
    expect([page1.totals?.bills, page1.totals?.grandTotal, page1.bills.length, page2.bills.length, page2.before]).toEqual([130, 1300, 100, 30, null]);
    // Made within the same millisecond, some have no order among themselves here; a counter's own ids count up.
    expect([...page1.bills, ...page2.bills].map((b) => b.number).sort()).toEqual(busy.map((b) => b.body.number));

    // The counter asks whether its last bill is still there.
    const has = async (lastBill: string, headers = device) => (await call('POST', '/counter/hello', { lastBill }, headers)).json['hasLast'];
    expect([await has(first.body.id), await has(billOf([[soap, 1]]).body.id), await has('nonsense'), await has(first.body.id, stranger.device)]).toEqual([true, false, true, false]);

    // Another shop's counter may have a bill of the same id and number form; neither sees the other's.
    expect(await send([first], stranger.device)).toEqual(['refused NUMBER']);
    await call('POST', `/terminals/${shop.terminalId}/deactivate`, { reason: 'PC lost' }, auth);
    expect((await call('POST', '/counter/messages', { messages: [first] }, device)).status).toBe(401);
  }, 60_000);

  it('takes back goods with a credit note of the counter: the bill stays, the stock returns to its batches, and no figure is believed that the bill does not give (ADR-034, WSO-057, AC-POS-006)', async () => {
    const alt = String((Number(suffix) + 57) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    const orgId = ((await call('POST', '/organisations', { legalName: 'Return Stores', tradeName: 'Return Stores', gstScheme: 'unregistered', ownerName: 'Devi' }, auth)).json['organisation'] as Json)['id'] as string;
    const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
    const created = await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, auth);
    const device = { authorization: `Device ${(await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
    const item = async (body: Json) => (((await call('POST', '/catalogue/products', { tax_class: 'GST5', ...body }, auth)).json['variant'] as Json)['id'] as string);
    const [milk, rice] = [await item({ name: 'Milk', selling_price: 30.5, track_batches: true }), await item({ name: 'Rice', selling_price: 61.37, unit: 'KG' })];
    const stock = async (variantId: string, quantity: number, batch?: Json) => expect((await call('POST', '/inventory/adjustments', { branchId: branch.id, variantId, reason: 'opening', quantity, ...(batch ? { batch } : {}) }, auth)).status).toBe(201);
    await stock(milk, 2, { batchNo: 'SOON', expiryDate: addDays(todayInIndia(), 2) });
    await stock(milk, 5, { batchNo: 'LATE', expiryDate: addDays(todayInIndia(), 9) });
    await stock(rice, 10);
    const onHand = async (variantId: string) => {
      const view = (await call('GET', `/inventory/batches?variantId=${variantId}&branchId=${branch.id}`, undefined, auth)).json;
      return [view['onHand'], ...(view['batches'] as Json[]).map((b) => `${b['batchNo']} ${b['onHand']}`)];
    };
    const send = async (...messages: unknown[]) => ((await call('POST', '/counter/messages', { messages }, device)).json['answers'] as Array<{ status: string; reason?: string }>).map((a) => (a.reason ? `${a.status} ${a.reason}` : a.status));

    // The counter's own library makes the messages.
    const room = resolve(__dirname, '../../../../tmp');
    mkdirSync(room, { recursive: true });
    const dir = mkdtempSync(join(room, 'api-credit-'));
    const shop = { name: 'Return Stores', nameTa: null, address: 'x', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'unregistered' as const, gstin: null, fssai: null, hsnDigits: 4 as const, test: true };
    const store = new CounterStore(join(dir, 'counter.db'), { branch: branch.invoicePrefix, counter: 'K1', roundToRupee: true, shop });
    try {
      const line = (variantId: string, name: string, unit: string, qtyMilli: number, pricePaise: number): BillLineInput => ({ variantId, name, nameTa: null, unit, hsnCode: null, qtyMilli, pricePaise, mrpPaise: null, discountPaise: 0, ratePercent: 0, cessPercent: 0 });
      const lines = [line(milk, 'Milk', 'PCS', 4_000, 3_050), line(rice, 'Rice', 'KG', 1_255, 6_137)];
      const { grandPaise } = billTotals(lines, true);
      const bill = store.commit({ type: 'S', billDate: todayInIndia(), lines, payments: [{ mode: 'cash', amountPaise: grandPaise }] });
      const other = store.commit({ type: 'S', billDate: todayInIndia(), lines: [line(milk, 'Milk', 'PCS', 1_000, 3_000)], payments: [{ mode: 'cash', amountPaise: 3_000 }] });
      expect(await send(...store.waiting())).toEqual(['applied', 'applied']);
      expect([await onHand(milk), (await onHand(rice))[0]]).toEqual([[2, 'LATE 2'], 8.745]);
      const sofar = store.waiting().length;
      const back = (billId: string, came: Array<[number, number]>, restock = true) => store.takeBack({ billId, lines: came.map(([lineNo, qtyMilli]) => ({ lineNo, qtyMilli })), mode: 'cash', reason: 'Sour', restock, recipient: null }, todayInIndia(), new Date(), { by: { id: randomUUID(), name: 'Anbu' }, approvedBy: { id: randomUUID(), name: 'Devi' } });

      // Three of four milks, to the batch that expires last first; a part of the rice; then the rest, spoilt.
      const first = back(bill.id, [[1, 3_000], [2, 400]]);
      const second = back(bill.id, [[1, 1_000], [2, 855]], false);
      expect(first.grandPaise + second.grandPaise).toBe(grandPaise);
      const [one, two] = store.waiting().slice(sofar);
      // Before the first is here the second is worked out differently, and is refused; so the counter's order matters. A lie of any kind is refused too.
      const lie = (over: Json, n: number) => { const id = ulid(); return { type: one.type, key: `${id}:CreditNoteCreated:1`, body: { ...one.body, id, number: first.number.replace('000001', String(n).padStart(6, '0')), ...over } }; };
      const more = first.lines.map((l) => ({ ...l, qtyMilli: l.qtyMilli * 2 }));
      expect(await send(lie({ grandPaise: first.grandPaise + 100, roundOffPaise: first.roundOffPaise + 100 }, 11), lie({ lines: more }, 12), lie({ against: { ...first.against, id: ulid() } }, 13), lie({ against: { ...first.against, number: other.number } }, 14), lie({ number: 'CXXK1/27/000001' }, 0), lie({ mode: 'gift' }, 15), lie({ reason: '' }, 16))).toEqual(
        ['refused SUM', 'refused RETURNED', 'refused BILL', 'refused BILL', 'refused NUMBER', 'refused SHAPE', 'refused SHAPE']);
      expect((await onHand(milk))[0]).toBe(2);
      // The answer was lost: the same again, several at the same moment.
      const together = (await Promise.all(Array.from({ length: 4 }, () => send(one)))).flat();
      expect(together.sort()).toEqual(['applied', 'duplicate', 'duplicate', 'duplicate']);
      expect([await onHand(milk), (await onHand(rice))[0]]).toEqual([[5, 'SOON 1', 'LATE 4'], 9.145]);
      expect(await send(two, two)).toEqual(['applied', 'duplicate']);
      // The spoilt ones came in and went out again.
      expect([await onHand(milk), (await onHand(rice))[0]]).toEqual([[5, 'SOON 1', 'LATE 4'], 9.145]);
      const ledger = (await call('GET', `/inventory/movements?variantId=${milk}&branchId=${branch.id}`, undefined, auth)).json as unknown as Json[];
      expect(ledger.filter((m) => m['refType'] === 'credit_note').map((m) => [m['reason'], m['batchNo'], m['qtyDelta']]).sort()).toEqual([['return', 'LATE', 2], ['return', 'SOON', 1], ['return', 'SOON', 1], ['wastage', 'SOON', -1]]);
      // Nothing is left to come back, with another number either.
      expect(await send(lie({}, 17))).toEqual(['refused RETURNED']);

      // The owner reads it with the day, with the bill, and by its number; the bill is as it was.
      const day = (await call('GET', '/sales/bills', undefined, auth)).json;
      expect(day['totals']).toMatchObject({ bills: 2, grandTotal: (grandPaise + 3_000) / 100, returned: { notes: 2, amount: grandPaise / 100 } });
      expect(day['returns']).toMatchObject([{ number: second.number, restocked: false }, { number: first.number, billNumber: bill.number, reason: 'Sour', by: 'Anbu', approvedBy: 'Devi', lines: [{ name: 'Milk', qty: 3 }, { name: 'Rice', qty: 0.4 }] }]);
      const found = (await call('GET', `/sales/bills?number=${encodeURIComponent(first.number)}`, undefined, auth)).json;
      expect([found['bills'], (found['returns'] as Json[]).map((r) => r['number'])]).toEqual([[], [first.number]]);
      const billId = (day['bills'] as Json[]).find((b) => b['number'] === bill.number)?.['id'];
      expect((await call('GET', `/sales/bills/${billId}`, undefined, auth)).json).toMatchObject({ grandTotal: grandPaise / 100, returns: [{ number: second.number }, { number: first.number }] });
      expect((await call('POST', '/counter/hello', { lastBill: second.id }, device)).json['hasLast']).toBe(true);

      const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
      await owner.connect();
      try {
        expect((await owner.query(`SELECT count(*)::int AS n FROM core.audit_log WHERE org_id = $1 AND action = 'goods_returned'`, [orgId])).rows).toEqual([{ n: 2 }]);
      } finally {
        await owner.end();
      }
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('keeps the kadan book: what is owed is the sum of its entries, an entry is made once, and a person can be forgotten without the books losing a rupee (ADR-035, WSO-058, AC-CRM-002)', async () => {
    const alt = String((Number(suffix) + 58) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    const orgId = ((await call('POST', '/organisations', { legalName: 'Kadan Stores', tradeName: 'Kadan Stores', gstScheme: 'unregistered', ownerName: 'Devi' }, auth)).json['organisation'] as Json)['id'] as string;
    const fields = (r: { json: Json }) => (r.json['errors'] as Json[]).map((e) => [e['field'], e['code']]);
    const add = (body: Json, headers = auth) => call('POST', '/customers', { id: randomUUID(), ...body }, headers);

    expect(fields(await add({ id: 'x', name: '123', phone: '12345', gstin: 'nope', limit: -1, language: 'fr', openingBalance: '1.005', marketingConsent: 'yes' }))).toEqual([['name', 'WORDS'], ['phone', 'PHONE'], ['gstin', 'GSTIN'], ['limit', 'AMOUNT'], ['language', 'LANGUAGE'], ['marketingConsent', 'CONSENT'], ['id', 'ID'], ['openingBalance', 'AMOUNT']]);
    expect(fields(await add({}))).toEqual([['name', 'WORDS']]);
    const selviId = randomUUID();
    const selviBody = { id: selviId, name: '  Selvi   Raman ', nameTa: 'செல்வி', phone: '+91 98765 43210', address: '4, Car Street', limit: 2_000, openingBalance: 1_250.5, marketingConsent: true };
    // Two clicks at the same moment are one customer with one opening balance.
    const [once, twice] = await Promise.all([add(selviBody), add(selviBody)]);
    expect([once.status, twice.status]).toEqual([201, 201]);
    for (const r of [once, twice]) expect(r.json).toMatchObject({ id: selviId, name: 'Selvi Raman', phone: '9876543210', limit: 2_000, balance: 1_250.5, marketingConsentAt: expect.any(String), lastPaidOn: null });
    const taken = await add({ name: 'Other', phone: '09876543210' });
    expect([taken.status, taken.json['code'], taken.json['customer']]).toEqual([409, 'CUSTOMER_PHONE', { id: selviId, name: 'Selvi Raman' }]);
    for (let i = 0; i < 40; i++) {
      const same = { id: randomUUID(), name: 'Twice', phone: `80000000${String(i).padStart(2, '0')}`, openingBalance: 5 };
      expect((await Promise.all(Array.from({ length: 8 }, () => add(same)))).map((r) => [r.status, r.json['balance']])).toEqual(Array(8).fill([201, 5]));
    }
    const mani = (await add({ name: 'Mani 100%' })).json['id'] as string;
    const find = async (query: string) => ((await call('GET', `/customers?q=${encodeURIComponent(query)}`, undefined, auth)).json['customers'] as Json[]).map((c) => c['name']);
    expect([await find('se'), await find('செ'), await find('98'), await find('+91 98765'), await find('%'), await find('_'), await find('zz')]).toEqual([['Selvi Raman'], ['Selvi Raman'], ['Selvi Raman'], ['Selvi Raman'], ['Mani 100%'], [], []]);

    // Payments and corrections, two hundred of them in random order: the balance and each line of the statement are their sum.
    const enter = (id: string, kind: 'receipts' | 'adjustments', body: Json, headers = auth) => call('POST', `/customers/${id}/${kind}`, { id: randomUUID(), ...body }, headers);
    for (const [body, bad] of [[{ amount: 0 }, 'amount'], [{ amount: -5 }, 'amount'], [{ amount: 1.005 }, 'amount'], [{ amount: 5, date: addDays(todayInIndia(), 1) }, 'date'], [{ amount: 5, mode: 'kadan' }, 'mode'], [{ amount: 5, id: 'x' }, 'id']] as Array<[Json, string]>) expect(fields(await enter(selviId, 'receipts', body)).map(([f]) => f), JSON.stringify(body)).toEqual([bad]);
    expect(fields(await enter(selviId, 'adjustments', { amount: 5, note: '12' }))).toEqual([['note', 'WORDS']]);
    let sum = 125_050;
    const byDay = new Map<string, number>();
    const all = Array.from({ length: 200 }, (_, i) => ({ paise: 1 + ((i * 7_919) % 30_000), kind: i % 3 === 0 ? ('adjustments' as const) : ('receipts' as const), up: i % 6 === 0, date: addDays(todayInIndia(), -(i % 40)) }));
    for (let i = 0; i < all.length; i += 10)
      await Promise.all(all.slice(i, i + 10).map(async (e) => {
        const signed = e.kind === 'receipts' || !e.up ? -e.paise : e.paise;
        sum += signed;
        byDay.set(e.date, (byDay.get(e.date) ?? 0) + signed);
        const done = await enter(selviId, e.kind, { amount: (e.kind === 'receipts' ? e.paise : signed) / 100, date: e.date, ...(e.kind === 'adjustments' ? { note: 'Written wrongly' } : { mode: 'upi' }) });
        expect(done.status, JSON.stringify(done.json)).toBe(201);
      }));
    expect((await call('GET', `/customers/${selviId}`, undefined, auth)).json['balance']).toBe(sum / 100);
    const whole = (await call('GET', `/customers/${selviId}/statement`, undefined, auth)).json as unknown as { before: number; after: number; entries: Array<{ amount: number; balance: number; date: string }> };
    expect([whole.before, whole.after, whole.entries.length]).toEqual([0, sum / 100, 201]);
    let run = 0;
    for (const e of whole.entries) expect(Math.round(e.balance * 100)).toBe((run += Math.round(e.amount * 100)));
    const from = addDays(todayInIndia(), -10);
    const part = (await call('GET', `/customers/${selviId}/statement?from=${from}&to=${addDays(todayInIndia(), -5)}`, undefined, auth)).json as unknown as typeof whole;
    const upTo = (day: string) => [...byDay].filter(([d]) => d < day).reduce((n, [, p]) => n + p, 0) / 100;
    expect([part.before, part.after]).toEqual([upTo(from), upTo(addDays(todayInIndia(), -4))]);
    for (const wrong of ['?from=x', `?from=${todayInIndia()}&to=${from}`]) expect((await call('GET', `/customers/${selviId}/statement${wrong}`, undefined, auth)).status, wrong).toBe(400);

    // The same payment five times at once is one; its id with another amount is refused and not taken for it.
    const paid = { id: randomUUID(), amount: 100, mode: 'cash' };
    expect((await Promise.all(Array.from({ length: 5 }, () => enter(selviId, 'receipts', paid)))).map((r) => [r.status, r.json['balance']])).toEqual(Array(5).fill([201, sum / 100 - 100]));
    expect((await enter(selviId, 'receipts', { ...paid, amount: 90 })).json['code']).toBe('ENTRY_EXISTS');
    expect((await enter(mani, 'receipts', paid)).json['code']).toBe('ENTRY_EXISTS');
    expect((await enter(randomUUID(), 'receipts', { amount: 5 })).status).toBe(404);

    // Who may do what: the manager all but corrections and forgetting, the accountant reads, the cashier and a counter nothing; another shop sees nobody.
    const person = async (role: string, n: number) => {
      expect((await call('POST', '/users', { name: role, phone: `9${alt}${n}`, role }, auth)).status).toBe(201);
      return { authorization: `Bearer ${(await signIn(`9${alt}${n}`)).token}`, 'x-org-id': orgId };
    };
    const [manager, accountant, cashier] = [await person('manager', 1), await person('accountant', 2), await person('cashier', 3)];
    const tries = async (who: Record<string, string>) => [(await call('GET', '/customers', undefined, who)).status, (await add({ name: 'New' }, who)).status, (await enter(mani, 'receipts', { amount: 1 }, who)).status, (await enter(mani, 'adjustments', { amount: 1, note: 'Why not' }, who)).status, (await call('POST', `/customers/${mani}/erase`, {}, who)).status];
    expect([await tries(manager), await tries(accountant), await tries(cashier)]).toEqual([[200, 201, 201, 403, 403], [200, 403, 403, 403, 403], [403, 403, 403, 403, 403]]);
    const stranger = { authorization: `Bearer ${(await signIn(`9${alt}5`)).token}` };
    await call('POST', '/organisations', { legalName: 'Other Kadan', tradeName: 'Other Kadan', gstScheme: 'unregistered', ownerName: 'X' }, stranger);
    expect((await call('GET', '/customers', undefined, stranger)).json).toMatchObject({ customers: [], owing: { customers: 0, amount: 0 } });
    for (const url of [`/customers/${selviId}`, `/customers/${selviId}/statement`]) expect((await call('GET', url, undefined, stranger)).status).toBe(404);
    // The same number is another shop's customer as well.
    expect((await add({ name: 'Selvi', phone: '9876543210', openingBalance: 5 }, stranger)).status).toBe(201);

    // Consent is taken back as easily as it is given; what is not sent stays.
    const changed = await call('PATCH', `/customers/${selviId}`, { marketingConsent: false, limit: '' }, auth);
    expect(changed.json).toMatchObject({ marketingConsentAt: null, limit: null, name: 'Selvi Raman', phone: '9876543210' });
    // Forgotten only when settled; then no detail is left, not in the log either, and the entries still add up.
    expect((await call('POST', `/customers/${selviId}/erase`, {}, auth)).json['code']).toBe('NOT_SETTLED');
    const now = (await call('GET', `/customers/${selviId}`, undefined, auth)).json['balance'] as number;
    expect((await enter(selviId, 'adjustments', { amount: -now, note: 'Settled between us' })).json['balance']).toBe(0);
    expect((await call('POST', `/customers/${selviId}/erase`, {}, auth)).json).toMatchObject({ erased: true, name: '', nameTa: null, phone: null, address: null, balance: 0 });
    expect(await find('se')).toEqual([]);
    expect([(await enter(selviId, 'receipts', { amount: 5 })).json['code'], (await call('PATCH', `/customers/${selviId}`, { name: 'Selvi' }, auth)).json['code']]).toEqual(['CUSTOMER_ERASED', 'CUSTOMER_ERASED']);
    expect((await add({ name: 'Selvi again', phone: '9876543210' })).status).toBe(201);
    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    try {
      const { rows } = await owner.query(`SELECT string_agg(coalesce(before::text, '') || coalesce(after::text, '') || coalesce(reason, ''), ' ') AS log, count(*)::int AS n FROM core.audit_log WHERE org_id = $1 AND entity = 'customer' AND entity_id = $2`, [orgId, selviId]);
      expect(rows[0].n).toBeGreaterThan(200);
      expect(rows[0].log).not.toMatch(/Selvi|செல்வி|98765|Car Street/);
      await expect(owner.query(`INSERT INTO crm.kadan_entry (org_id, id, customer_id, entry_date, type, amount, mode) VALUES ($1, gen_random_uuid(), $2, now(), 'receipt', 5, 'cash')`, [orgId, mani])).rejects.toThrow(/kadan_entry_sign_ck/);
    } finally {
      await owner.end();
    }
  }, 60_000);

  it('writes kadan from a counter into the book once, tells counters who changed, and loses no bill for want of its customer (ADR-035, WSO-059, AC-CRM-002, AC-POS-007)', async () => {
    const alt = String((Number(suffix) + 59) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    await call('POST', '/organisations', { legalName: 'Account Stores', tradeName: 'Account Stores', gstScheme: 'unregistered', ownerName: 'Devi' }, auth);
    const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
    const created = await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, auth);
    const device = { authorization: `Device ${(await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
    const rice = (((await call('POST', '/catalogue/products', { name: 'Rice', selling_price: 1_000, tax_class: 'NIL' }, auth)).json['variant'] as Json)['id'] as string);
    const send = async (...messages: unknown[]) => ((await call('POST', '/counter/messages', { messages }, device)).json['answers'] as Array<{ status: string; reason?: string }>).map((a) => (a.reason ? `${a.status} ${a.reason}` : a.status));
    interface Feed { whole: boolean; customers: Array<{ id: string; name: string; phone: string | null; limitPaise: number | null; balancePaise: number }>; gone: string[]; bookmark: string }
    const feed = async (since = '') => (await call('GET', `/counter/customers?since=${since}`, undefined, device)).json as unknown as Feed;
    expect([(await call('GET', '/counter/customers')).status, (await call('GET', '/counter/customers', undefined, auth)).status, (await call('GET', '/counter/customers?after=x', undefined, device)).status]).toEqual([401, 403, 400]);
    const selvi = randomUUID();
    await call('POST', '/customers', { id: selvi, name: 'Selvi', phone: '9876543210', limit: 500, openingBalance: 100 }, auth);
    const all = await feed();
    expect(all).toMatchObject({ whole: true, customers: [{ id: selvi, name: 'Selvi', phone: '9876543210', limitPaise: 50_000, balancePaise: 10_000 }], gone: [] });

    const room = resolve(__dirname, '../../../../tmp');
    mkdirSync(room, { recursive: true });
    const dir = mkdtempSync(join(room, 'api-kadan-'));
    const shop = { name: 'Account Stores', nameTa: null, address: 'x', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'unregistered' as const, gstin: null, fssai: null, hsnDigits: 4 as const, test: true };
    const store = new CounterStore(join(dir, 'counter.db'), { branch: branch.invoicePrefix, counter: 'K1', roundToRupee: true, shop });
    try {
      const [anbu, bala] = ['Anbu', 'Bala'].map((name) => ({ id: randomUUID(), name }));
      const sell = (customer: { id: string; name: string } | null, kadanPaise: number, restMode: 'cash' | 'upi' = 'cash') =>
        store.commit({ type: 'S', billDate: todayInIndia(), lines: [{ variantId: rice, name: 'Rice', nameTa: null, unit: 'PCS', hsnCode: null, qtyMilli: 1_000, pricePaise: 100_000, mrpPaise: null, discountPaise: 0, ratePercent: 0, cessPercent: 0 }], payments: kadanPaise === 100_000 ? [{ mode: 'kadan', amountPaise: kadanPaise }] : [{ mode: 'cash', amountPaise: 40_000 }, { mode: restMode, amountPaise: 60_000 - kadanPaise, ...(restMode === 'upi' ? { unverified: true } : {}) }, ...(kadanPaise ? [{ mode: 'kadan' as const, amountPaise: kadanPaise }] : [])] }, new Date(), { by: anbu, approvedBy: bala }, customer && { ...customer, nameTa: null, owedPaise: 0 });
      // ₹400 cash, ₹300 UPI, ₹300 kadan (AC-POS-007); someone new, whose number is Selvi's; a payment; and someone whose own message never came.
      store.openShift(0, anbu);
      const three = sell({ id: selvi, name: 'Selvi' }, 30_000, 'upi');
      const [mani, lost] = [randomUUID(), randomUUID()];
      store.addCustomer({ id: mani, name: 'Mani', nameTa: null, phone: '9876543210', address: null, limitPaise: 0 }, anbu);
      sell({ id: mani, name: 'Mani' }, 100_000);
      store.receiveKadan({ customer: { id: selvi, name: 'Selvi', nameTa: null, owedPaise: 0 }, amountPaise: 15_050, mode: 'cash' }, todayInIndia(), new Date(), { by: anbu });
      sell({ id: lost, name: 'Lost' }, 100_000);
      store.takeBack({ billId: three.id, lines: [{ lineNo: 1, qtyMilli: 100 }], mode: 'kadan', reason: 'Damp', restock: true, recipient: null }, todayInIndia(), new Date(), { by: anbu, approvedBy: bala });
      expect(store.closeShift(40_000 + 15_050, null, anbu)).toMatchObject({ report: { reason: null, byMode: [{ mode: 'cash', amountPaise: 40_000 }, { mode: 'kadan', amountPaise: 230_000 }, { mode: 'upi', amountPaise: 30_000 }] } });
      const messages = store.waiting();
      expect(await send(...messages)).toEqual(messages.map(() => 'applied'));
      expect((await Promise.all([send(...messages), send(...messages)])).flat().every((a) => a === 'duplicate')).toBe(true);

      const book = async (id: string) => ((await call('GET', `/customers/${id}/statement`, undefined, auth)).json['entries'] as Json[]).map((e) => [e['type'], e['amount'], e['balance'], e['mode'], e['by'], e['approvedBy'], e['refNumber'] !== null]);
      expect(await book(selvi)).toEqual([['opening', 100, 100, null, 'Devi', null, false], ['sale', 300, 400, null, 'Anbu', 'Bala', true], ['receipt', -150.5, 249.5, 'cash', 'Anbu', null, false], ['return', -100, 149.5, null, 'Anbu', 'Bala', true]]);
      // The number stays Selvi's; Mani is there without it, and Lost by the name on the bill.
      expect((await call('GET', `/customers/${mani}`, undefined, auth)).json).toMatchObject({ name: 'Mani', phone: null, limit: 0, balance: 1_000 });
      expect((await call('GET', `/customers/${lost}`, undefined, auth)).json).toMatchObject({ name: 'Lost', balance: 1_000 });
      const day = (await call('GET', '/sales/bills', undefined, auth)).json;
      expect((day['totals'] as Json)['byMode']).toEqual([{ mode: 'cash', amount: 400, unverified: 0 }, { mode: 'upi', amount: 300, unverified: 300 }, { mode: 'kadan', amount: 2_300, unverified: 0 }]);
      const billId = (day['bills'] as Json[]).find((b) => b['number'] === three.number)?.['id'];
      expect((await call('GET', `/sales/bills/${billId}`, undefined, auth)).json).toMatchObject({ customer: { id: selvi, name: 'Selvi' }, approvedBy: 'Bala' });
      expect((await call('GET', '/sales/shifts', undefined, auth)).json['shifts']).toMatchObject([{ received: 150.5, cashReceived: 150.5, expected: 550.5, counted: 550.5 }]);

      // Only who changed, what they owe included; whoever was forgotten is gone.
      const changed = await feed(all.bookmark);
      expect([changed.whole, new Map(changed.customers.map((c) => [c.name, c.balancePaise]))]).toEqual([false, new Map([['Selvi', 14_950], ['Mani', 100_000], ['Lost', 100_000]])]);
      expect((await feed(changed.bookmark)).customers.length).toBeLessThanOrEqual(3);
      await call('POST', `/customers/${selvi}/receipts`, { id: randomUUID(), amount: 149.5, mode: 'upi' }, auth);
      expect((await feed((await feed()).bookmark)).customers.find((c) => c.id === selvi)?.balancePaise ?? 0).toBe(0);
      await call('POST', `/customers/${selvi}/erase`, {}, auth);
      expect((await feed(changed.bookmark)).gone).toEqual([selvi]);
      expect((await feed()).customers.map((c) => c.name).sort()).toEqual(['Lost', 'Mani']);

      // Kadan that is nobody's, onto an account a bill never was on, and what is no payment.
      const nobody = { ...messages[0].body, id: ulid() };
      delete (nobody as Json)['customer'];
      const cashBill = sell(null, 0);
      const back = store.takeBack({ billId: cashBill.id, lines: [{ lineNo: 1, qtyMilli: 1_000 }], mode: 'cash', reason: 'Damp', restock: true, recipient: null }, todayInIndia());
      const [bill, note] = store.waiting().slice(-2);
      const paid = messages.find((m) => m.type === 'KadanReceived') as (typeof messages)[number];
      const other = (body: Json) => { const id = ulid(); return { key: `${id}:KadanReceived:1`, type: 'KadanReceived', body: { ...paid.body, id, ...body } }; };
      expect(await send({ key: `${nobody.id}:BillCreated:1`, type: 'BillCreated', body: nobody }, bill, { ...note, body: { ...note.body, mode: 'kadan' } }, other({ amountPaise: 0 }), other({ mode: 'kadan' }), other({ customer: { id: 'x', name: 'y' } }))).toEqual(['refused SHAPE', 'applied', 'refused BILL', 'refused SHAPE', 'refused SHAPE', 'refused SHAPE']);
      expect(back.grandPaise).toBe(100_000);
      expect((await call('POST', '/counter/hello', { lastBill: (paid.body as { id: string }).id }, device)).json['hasLast']).toBe(true);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('keeps a bill to a business of another State with its GSTIN and IGST, its return too, and refuses one that asks for both taxes (ADR-036, WSO-060, ISS-076, ISS-077)', async () => {
    const alt = String((Number(suffix) + 60) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    const made = await call('POST', '/organisations', { legalName: 'Border Stores', tradeName: 'Border Stores', gstScheme: 'regular', gstin: '33AAAAA0000A1Z0', ownerName: 'Devi' }, auth);
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
    const created = await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, auth);
    const device = { authorization: `Device ${(await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
    const oil = (((await call('POST', '/catalogue/products', { name: 'Oil', selling_price: 118, tax_class: 'GST18', hsn_code: '1512' }, auth)).json['variant'] as Json)['id'] as string);
    const send = async (...messages: unknown[]) => ((await call('POST', '/counter/messages', { messages }, device)).json['answers'] as Array<{ status: string; reason?: string }>).map((a) => (a.reason ? `${a.status} ${a.reason}` : a.status));
    const room = resolve(__dirname, '../../../../tmp');
    mkdirSync(room, { recursive: true });
    const dir = mkdtempSync(join(room, 'api-igst-'));
    const shop = { name: 'Border Stores', nameTa: null, address: 'x', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'regular' as const, gstin: '33AAAAA0000A1Z0', fssai: null, hsnDigits: 4 as const, test: true };
    const store = new CounterStore(join(dir, 'counter.db'), { branch: branch.invoicePrefix, counter: 'K1', roundToRupee: true, shop });
    try {
      const kerala = { state: 'Kerala', stateCode: '32' };
      const firm = { name: 'Kochi Traders', address: 'Kochi', ...kerala, gstin: '32AAAFA1234A1ZN' };
      const lines = [{ variantId: oil, name: 'Oil', nameTa: null, unit: 'PCS', hsnCode: '1512', qtyMilli: 3_000, pricePaise: 11_800, mrpPaise: null, discountPaise: 0, ratePercent: 18, cessPercent: 0 }];
      const sale = { type: 'I' as const, billDate: todayInIndia(), lines, payments: [{ mode: 'cash' as const, amountPaise: 35_400 }], recipient: firm };
      const away = store.commit({ ...sale, place: kerala });
      store.commit(sale);
      store.takeBack({ billId: away.id, lines: [{ lineNo: 1, qtyMilli: 1_000 }], mode: 'cash', reason: 'Leaked', restock: false, recipient: firm }, todayInIndia());
      const [first, here, note] = store.waiting();
      // What asks for both, for IGST within the State, or for a State there is not, is no bill; nor is a GSTIN that is none.
      const lie = (over: Json, line: Json = {}) => { const id = ulid(); return { key: `${id}:BillCreated:1`, type: 'BillCreated', body: { ...first.body, id, ...over, lines: [{ ...(first.body as { lines: object[] }).lines[0], ...line }] } }; };
      expect(await send(lie({ cgstPaise: 2_700, sgstPaise: 2_700, igstPaise: 0 }, { cgstPaise: 2_700, sgstPaise: 2_700, igstPaise: 0 }), lie({ place: null }), lie({ place: { state: 'Tamil Nadu', stateCode: '33' } }), lie({ place: { state: 'X', stateCode: '99' } }), lie({ recipient: { ...firm, gstin: 'x' } }))).toEqual(['refused SUM', 'refused SUM', 'refused SUM', 'refused SHAPE', 'refused SHAPE']);
      expect(await send(first, here, { ...note, key: `${ulid()}:x`, body: note.body }, note)).toEqual(['applied', 'applied', 'refused SHAPE', 'applied']);
      // A counter of before IGST says nothing of it.
      const old = JSON.parse(JSON.stringify(here)) as { key: string; body: Json & { lines: Json[] } };
      const oldId = ulid();
      for (const x of [old.body, ...old.body.lines]) delete x['igstPaise'];
      delete old.body['place'];
      expect(await send({ ...old, key: `${oldId}:BillCreated:1`, body: { ...old.body, id: oldId, number: String(old.body['number']).replace('000002', '000003') } })).toEqual(['applied']);

      const day = (await call('GET', '/sales/bills', undefined, auth)).json as Json & { bills: Json[] };
      expect(day['totals']).toMatchObject({ bills: 3, taxableValue: 900, tax: 162, returned: { notes: 1, amount: 118, taxableValue: 100, tax: 18 } });
      const read = async (n: number) => (await call('GET', `/sales/bills/${day.bills.find((b) => String(b['number']).endsWith(`00000${n}`))?.['id']}`, undefined, auth)).json;
      expect(await read(1)).toMatchObject({ cgst: 0, sgst: 0, igst: 54, placeOfSupply: kerala, recipient: { gstin: '32AAAFA1234A1ZN', stateCode: '32' }, returns: [{ amount: 118 }] });
      expect(await read(2)).toMatchObject({ cgst: 27, sgst: 27, igst: 0, placeOfSupply: null, recipient: { gstin: '32AAAFA1234A1ZN' } });
      expect(await read(3)).toMatchObject({ cgst: 27, sgst: 27, igst: 0, placeOfSupply: null });

      // On A4: from the cloud's copy the same sheet as from the counter's own (ADR-037).
      const idOf = (n: number) => String(day.bills.find((b) => String(b['number']).endsWith(`00000${n}`))?.['id']);
      const noteId = String((day['returns'] as Json[])[0]['id']);
      for (const lang of ['ta', 'en'] as const) {
        expect((await call('GET', `/sales/sheets/${idOf(1)}?lang=${lang}`, undefined, auth)).json).toEqual(JSON.parse(JSON.stringify(sheetOf(store.bill(away.id) as KeptBill, lang))));
        expect((await call('GET', `/sales/sheets/${noteId}?lang=${lang}`, undefined, auth)).json).toEqual(JSON.parse(JSON.stringify(sheetOf(store.document() as KeptCredit, lang))));
      }
      // A link: without signing in, for this bill only, until it is ended or its time is over. Its secret is kept nowhere.
      const open = async (token: unknown) => call('POST', '/shared/bill', { token, lang: 'en' });
      const link = await call('POST', `/sales/bills/${idOf(1)}/share`, {}, auth);
      expect([link.status, link.json['path']]).toEqual([201, expect.stringMatching(/^\/b#[\w-]{54}$/)]);
      const token = String(link.json['path']).slice(3);
      expect(Math.round((Date.parse(String(link.json['expiresAt'])) - Date.now()) / 86_400_000)).toBe(30);
      expect((await open(token)).json).toMatchObject({ number: away.number, buyer: { name: 'Kochi Traders' } });
      for (const wrong of [undefined, '', 'x', token.slice(0, -1), `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`, randomBytes(40).toString('base64url')]) expect([(await open(wrong)).status, (await open(wrong)).json['code']], String(wrong)).toEqual([404, 'LINK_GONE']);
      expect((await call('POST', `/sales/bills/${noteId}/share`, {}, auth)).status).toBe(404);
      expect((await call('PUT', '/settings/bills.share_days', { value: 0 }, auth)).status).toBe(400);
      expect((await call('PUT', '/settings/bills.share_days', { value: 7 }, auth)).status).toBe(200);
      const week = await call('POST', `/sales/bills/${idOf(1)}/share`, {}, auth);
      expect(Math.round((Date.parse(String(week.json['expiresAt'])) - Date.now()) / 86_400_000)).toBe(7);
      const other = await call('POST', `/sales/bills/${idOf(2)}/share`, {}, auth);
      const stranger = { authorization: `Bearer ${(await signIn(`9${alt}5`)).token}` };
      await call('POST', '/organisations', { legalName: 'Other', tradeName: 'Other', gstScheme: 'unregistered', ownerName: 'X' }, stranger);
      for (const url of [`/sales/sheets/${idOf(1)}`]) expect((await call('GET', url, undefined, stranger)).status).toBe(404);
      for (const what of ['share', 'unshare']) expect([(await call('POST', `/sales/bills/${idOf(1)}/${what}`, {}, stranger)).status, (await call('POST', `/sales/bills/${idOf(1)}/${what}`, {})).status, (await call('POST', `/sales/bills/${idOf(1)}/${what}`, {}, device)).status]).toEqual([404, 401, 403]);
      const db = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
      await db.connect();
      try {
        const { rows } = await db.query('SELECT * FROM sales.bill_share WHERE bill_id = $1', [idOf(1)]);
        expect([rows.length, JSON.stringify(rows).includes(token)]).toEqual([2, false]);
        await db.query("UPDATE sales.bill_share SET created_at = now() - interval '8 days', expires_at = now() - interval '1 second' WHERE bill_id = $1", [idOf(2)]);
      } finally {
        await db.end();
      }
      expect((await open(String(other.json['path']).slice(3))).status).toBe(404);
      expect((await call('POST', `/sales/bills/${idOf(1)}/unshare`, {}, auth)).json).toEqual({ ended: 2 });
      expect((await open(token)).status).toBe(404);
      expect(logLines.join('\n')).not.toContain(token);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('gives a month in the tables of GSTR-1, on the page and in an Excel file, without test bills, and says what has not arrived (ADR-038, WSO-062, AC-FIN-002)', async () => {
    const alt = String((Number(suffix) + 73) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    expect((await call('POST', '/organisations', { legalName: 'Return Stores', tradeName: 'Return Stores', gstScheme: 'regular', gstin: '33AAAAA0000A1Z0', ownerName: 'Devi' }, auth)).status).toBe(201);
    const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
    const created = await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, auth);
    const device = { authorization: `Device ${(await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
    const item = async (name: string, tax_class: string, hsn_code: string) => (((await call('POST', '/catalogue/products', { name, selling_price: 118, tax_class, hsn_code }, auth)).json['variant'] as Json)['id'] as string);
    const oil = await item('Oil', 'GST18', '1512'), rice = await item('Rice', 'NIL', '1006'), milk = await item('Milk', 'EXEMPT', '0401');
    const room = resolve(__dirname, '../../../../tmp');
    mkdirSync(room, { recursive: true });
    const dir = mkdtempSync(join(room, 'api-gst-'));
    const shop = { name: 'Return Stores', nameTa: null, address: 'x', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'regular' as const, gstin: '33AAAAA0000A1Z0', fssai: null, hsnDigits: 4 as const };
    const store = new CounterStore(join(dir, 'counter.db'), { branch: branch.invoicePrefix, counter: 'K1', roundToRupee: true, shop });
    try {
      const kerala = { state: 'Kerala', stateCode: '32' };
      const firm = { name: 'Kochi Traders', address: 'Kochi', ...kerala, gstin: '32AAAFA1234A1ZN' };
      const line = (variantId: string, hsnCode: string | null, ratePercent: number, qtyMilli: number, unit = 'PCS') => ({ variantId, name: 'x', nameTa: null, unit, hsnCode, qtyMilli, pricePaise: 11_800, mrpPaise: null, discountPaise: 0, ratePercent, cessPercent: 0 });
      const sell = (lines: ReturnType<typeof line>[], amountPaise: number, over: object = {}) => store.commit({ type: lines.every((l) => l.ratePercent > 0) ? 'I' : lines.some((l) => l.ratePercent > 0) ? 'M' : 'B', billDate: todayInIndia(), lines, payments: [{ mode: 'cash', amountPaise }], recipient: null, ...over });
      sell([line(oil, '1512', 18, 3_000)], 35_400, { recipient: firm, place: kerala });
      const mixed = sell([line(oil, '1512', 18, 2_000), line(rice, '1006', 0, 1_500, 'KG'), line(milk, null, 0, 1_000, 'L')], 53_100);
      sell([line(oil, '1512', 18, 900_000)], 1_06_200_00, { recipient: { name: 'Big Buyer', address: 'Kochi', ...kerala }, place: kerala });
      store.takeBack({ billId: mixed.id, lines: [{ lineNo: 1, qtyMilli: 1_000 }], mode: 'cash', reason: 'Leaked', restock: false, recipient: { name: 'Mani', address: 'Karur', state: 'Tamil Nadu', stateCode: '33' } }, todayInIndia());
      sell([line(oil, '1512', 18, 1_000)], 11_800);
      const waiting = store.waiting();
      const send = async (messages: unknown[]) => ((await call('POST', '/counter/messages', { messages }, device)).json['answers'] as Array<{ status: string }>).map((a) => a.status);
      // The second plain invoice of the counter stays behind for now: its number is known to be missing only once a later one is here.
      const last = waiting[waiting.length - 1];
      const next = JSON.parse(JSON.stringify(last)) as { key: string; body: Json & { shop: Json } };
      const id = ulid();
      expect(await send([...waiting.slice(0, -1), { ...next, key: `${id}:BillCreated:1`, body: { ...next.body, id, number: String(next.body['number']).replace('000003', '000004'), shop: { ...next.body.shop, test: true } } }])).toEqual(['applied', 'applied', 'applied', 'applied', 'applied']);

      const month = todayInIndia().slice(0, 7);
      const read = async (query = `month=${month}`, headers: Record<string, string> = auth) => call('GET', `/reports/gst?${query}`, undefined, headers);
      const rows = (r: Json) => Object.fromEntries((r['tables'] as Json[]).map((x) => [x['table'], [x['count'], x['taxableValue'], x['igst'], x['cgst'], x['sgst']]]));
      const first = (await read()).json;
      expect(first).toMatchObject({ from: `${month}-01`, gstin: '33AAAAA0000A1Z0', gstins: ['33AAAAA0000A1Z0'], partial: false, outside: 0, files: true, test: { documents: 1, included: false }, bills: { count: 3, amount: 107085 }, notes: { count: 1, amount: 118 }, nil: { nilRated: 177, exempt: 118 }, withoutHsn: 118, refused: 0 });
      expect(rows(first)).toEqual({ b2b: [1, 300, 54, 0, 0], b2cl: [1, 90000, 16200, 0, 0], b2cs: [1, 100, 0, 9, 9], cdnr: [0, 0, 0, 0, 0], cdnur: [0, 0, 0, 0, 0] });
      expect((first['hsn'] as Json[]).map((h) => [h['registered'], h['hsnCode'], h['uqc'], h['ratePercent'], h['qty'], h['value'], h['taxableValue']])).toEqual([[true, '1512', 'PCS', 18, 3, 354, 300], [false, null, 'LTR', 0, 1, 118, 118], [false, '1006', 'KGS', 0, 1.5, 177, 177], [false, '1512', 'PCS', 18, 901, 106318, 90100]]);
      const missing = (r: Json) => (r['series'] as Json[]).reduce((n, s) => n + (s['missing'] as number), 0);
      expect(missing(first)).toBe(1);
      // It arrives late, and is in the figures; with the test bill they are others again.
      expect(await send([last])).toEqual(['applied']);
      const second = (await read()).json;
      expect([missing(second), rows(second)['b2cs']]).toEqual([0, [1, 200, 0, 18, 18]]);
      const withTest = (await read(`month=${month}&test=1`)).json;
      expect([withTest['test'], rows(withTest)['b2cs']]).toEqual([{ documents: 1, included: true }, [1, 300, 0, 27, 27]]);

      // What was bought: tax of a supplier with a GSTIN is credit, less what goes back; a cancelled bill is none, nor one of another month.
      const from = async (name: string, over: object) => (await call('POST', '/purchases/suppliers', { name, ...over }, auth)).json['id'] as string;
      const balaji = await from('Balaji', { gstin: '33AABCB1234D1Z9' }), away = await from('Kochi Oils', { gstin: '32AABCK1234D1Z5' }), farmer = await from('Farmer', {});
      const buy = async (supplierId: string, no: string, variantId: string, qty: number, over: object = {}) => {
        const made = await call('POST', '/purchases/bills', { branchId: branch.id, supplierId, supplierInvoiceNo: no, billDate: todayInIndia(), lines: [{ variantId, qty, unitCost: 100 }], ...over }, auth);
        expect(made.status, JSON.stringify(made.json)).toBe(201);
        return made.json;
      };
      const first1 = await buy(balaji, 'B-1', oil, 10);
      await buy(away, 'K-1', oil, 5);
      await buy(balaji, 'B-2', rice, 3);
      await buy(farmer, 'F-1', rice, 2);
      await buy(balaji, 'OLD', oil, 7, { billDate: addDays(`${month}-01`, -1) });
      const wrong = await buy(balaji, 'B-3', oil, 50);
      expect((await call('POST', `/purchases/bills/${wrong['id']}/cancel`, { reason: 'Entered twice' }, auth)).status).toBeLessThan(300);
      expect((await call('POST', `/purchases/bills/${first1['id']}/returns`, { returnDate: todayInIndia(), reference: 'DN-1', lines: [{ lineId: (first1['lines'] as Json[])[0]['id'], qty: 2 }] }, auth)).status).toBe(201);
      const third = (await read()).json;
      expect(third['summary']).toEqual({
        outward: { taxableValue: 90500, igst: 16254, cgst: 18, sgst: 18, cess: 0 }, untaxed: 295, interState: [{ stateCode: '32', state: 'Kerala', taxableValue: 90000, igst: 16200 }],
        credit: { taxableValue: 1300, igst: 90, cgst: 72, sgst: 72, cess: 0 }, inwardUntaxed: { interState: 0, intraState: 300 },
      });
      expect(third['purchases']).toEqual({ count: 4, amount: 2270, returns: { count: 1, amount: 236 }, taxWithoutGstin: 0 });

      // The Excel file: the same figures, and a line for every document.
      const excel = await call('POST', `/reports/gst/excel?month=${month}`, {}, auth);
      expect([excel.status, excel.json['name']]).toEqual([200, `GST-33AAAAA0000A1Z0-${month}.xlsx`]);
      const parts = unzipped(Buffer.from(String(excel.json['base64']), 'base64'));
      const cells = (n: number) => [...parts[`xl/worksheets/sheet${n}.xml`].matchAll(/<row [^>]*>(.*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c [^>]*>(?:<is><t[^>]*>(.*?)<\/t><\/is>|<v>(.*?)<\/v>)<\/c>/g)].map((c) => c[1] ?? c[2]));
      const names = [...parts['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
      expect(names).toEqual(['Summary', 'GSTR-3B', 'b2b', 'b2cl', 'b2cs', 'cdnr', 'cdnur', 'exemp', 'hsn(b2b)', 'hsn(b2c)', 'docs', 'Sales register', 'Purchase register']);
      expect(cells(3)[2]).toEqual(['32AAAFA1234A1ZN', 'Kochi Traders', expect.stringMatching(/000001$/), todayInIndia().split('-').reverse().join('-'), '354.00', '32-Kerala', 'N', '18', '300.00', '54.00', '0.00', '0.00', '0.00']);
      expect(cells(13).slice(2).map((r) => r[r.length - 1])).toEqual(expect.arrayContaining(['1180.00', '590.00', '300.00', '200.00', '-236.00']));
      expect(cells(2).find((r) => r[0].startsWith('4(A)(5)'))?.slice(1)).toEqual(['1300.00', '90.00', '72.00', '72.00', '0.00']);
      const register = cells(12).slice(2);
      expect(register).toHaveLength(5);
      expect(register.reduce((n, r) => n + Math.round(Number(r[r.length - 1]) * 100), 0)).toBe(Math.round((second['bills'] as Json)['amount'] as number * 100) - 11_800);

      // Nonsense is refused, a month to come too; who may see it, and who may take it away.
      for (const wrong of ['month=2026-13', 'month=2999-01', 'month=2026-11&months=3', `month=${month}&months=2`, `month=${month}&gstin=29AAAAA0000A1Z0`]) expect((await read(wrong)).status, wrong).toBe(400);
      expect((await read('month=2026-10&months=3')).json).toMatchObject({ from: '2026-10-01', to: '2026-12-31' });
      const { orgId } = (await call('GET', '/organisations/current', undefined, auth)).json['organisation'] ? { orgId: ((await call('GET', '/organisations/current', undefined, auth)).json['organisation'] as Json)['id'] as string } : { orgId: '' };
      const may: Record<string, number[]> = { manager: [200, 403], accountant: [200, 200], cashier: [403, 403] };
      for (const [i, role] of Object.keys(may).entries()) {
        expect((await call('POST', '/users', { name: role, phone: `9${alt}${i + 1}`, role }, auth)).status).toBe(201);
        const theirs = { authorization: `Bearer ${(await signIn(`9${alt}${i + 1}`)).token}`, 'x-org-id': orgId };
        expect([(await read(undefined, theirs)).status, (await call('POST', `/reports/gst/excel?month=${month}`, {}, theirs)).status], role).toEqual(may[role]);
      }
      const stranger = { authorization: `Bearer ${(await signIn(`9${alt}5`)).token}` };
      await call('POST', '/organisations', { legalName: 'Other', tradeName: 'Other', gstScheme: 'unregistered', ownerName: 'X' }, stranger);
      expect((await read(undefined, stranger)).json).toMatchObject({ files: false, gstin: null, bills: { count: 0, amount: 0 }, series: [], summary: null, purchases: { count: 0 } });
      expect([(await call('GET', '/reports/gst')).status, (await read(undefined, device)).status]).toEqual([401, 403]);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('keeps the day book: every rupee of a day once, late bills too, money of a drawer when somebody says what it was for (ADR-040, WSO-064, AC-FIN-001)', async () => {
    const alt = String((Number(suffix) + 87) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    await call('POST', '/organisations', { legalName: 'Day Stores', tradeName: 'Day Stores', gstScheme: 'unregistered', ownerName: 'Devi' }, auth);
    const orgId = ((await call('GET', '/organisations/current', undefined, auth)).json['organisation'] as Json)['id'] as string;
    const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
    const created = await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, auth);
    const device = { authorization: `Device ${(await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
    const rice = (((await call('POST', '/catalogue/products', { name: 'Rice', selling_price: 1_000, tax_class: 'NIL' }, auth)).json['variant'] as Json)['id'] as string);
    const selvi = randomUUID(), today = todayInIndia();
    await call('POST', '/customers', { id: selvi, name: 'Selvi', phone: '9876543210', limit: 5_000 }, auth);
    const balaji = (await call('POST', '/purchases/suppliers', { name: 'Balaji' }, auth)).json['id'] as string;
    const send = async (messages: unknown[]) => ((await call('POST', '/counter/messages', { messages }, device)).json['answers'] as Array<{ status: string }>).map((a) => a.status);
    const read = async (query = '', headers: Record<string, string> = auth) => call('GET', `/ledger/day-book?day=${today}${query}`, undefined, headers);
    const modes = (r: Json) => Object.fromEntries((r['byMode'] as Json[]).map((m) => [m['mode'], [m['in'], m['out']]]));
    const spend = async (over: Json, headers: Record<string, string> = auth) => call('POST', '/ledger/expenses', { id: randomUUID(), branchId: branch.id, category: 'rent', amount: 5_000, mode: 'bank', ...over }, headers);
    const room = resolve(__dirname, '../../../../tmp');
    mkdirSync(room, { recursive: true });
    const dir = mkdtempSync(join(room, 'api-day-'));
    const shop = { name: 'Day Stores', nameTa: null, address: 'x', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'unregistered' as const, gstin: null, fssai: null, hsnDigits: 4 as const };
    const store = new CounterStore(join(dir, 'counter.db'), { branch: branch.invoicePrefix, counter: 'K1', roundToRupee: true, shop });
    try {
      const anbu = { id: randomUUID(), name: 'Anbu' };
      const sell = (payments: Array<{ mode: 'cash' | 'upi' | 'kadan'; amountPaise: number }>, customer: { id: string; name: string } | null = null) =>
        store.commit({ type: 'S', billDate: today, lines: [{ variantId: rice, name: 'Rice', nameTa: null, unit: 'PCS', hsnCode: null, qtyMilli: 1_000, pricePaise: 100_000, mrpPaise: null, discountPaise: 0, ratePercent: 0, cessPercent: 0 }], payments, recipient: null }, new Date(), { by: anbu }, customer && { ...customer, nameTa: null, owedPaise: 0 });
      store.openShift(0, anbu);
      sell([{ mode: 'cash', amountPaise: 40_000 }, { mode: 'kadan', amountPaise: 60_000 }], { id: selvi, name: 'Selvi' });
      const late = sell([{ mode: 'upi', amountPaise: 100_000 }]);
      const back = sell([{ mode: 'cash', amountPaise: 100_000 }]);
      store.takeBack({ billId: back.id, lines: [{ lineNo: 1, qtyMilli: 1_000 }], mode: 'cash', reason: 'Stones', restock: true, recipient: { name: 'Mani', address: 'Karur', state: 'Tamil Nadu', stateCode: '33' } }, today, new Date(), { by: anbu });
      store.receiveKadan({ customer: { id: selvi, name: 'Selvi', nameTa: null, owedPaise: 0 }, amountPaise: 15_000, mode: 'cash' }, today, new Date(), { by: anbu });
      for (const [amount, why] of [[-15_000, 'Milk'], [-50_000, 'To the bank'], [20_000, 'Change']] as const) store.moveCash(amount, why, anbu);
      expect(store.closeShift(10_000, null, anbu)).toMatchObject({ report: { reason: null } });
      const messages = store.waiting(), held = messages.filter((m) => m.key.startsWith(late.id));
      expect(held).toHaveLength(1);
      expect(new Set(await send(messages.filter((m) => !held.includes(m))))).toEqual(new Set(['applied']));

      // Paid on the web: at a branch, and with none said. Rent; and tea that was entered twice.
      expect((await call('POST', `/customers/${selvi}/receipts`, { id: randomUUID(), amount: 50, mode: 'upi' }, auth)).status).toBe(201);
      expect((await call('POST', `/purchases/suppliers/${balaji}/payments`, { amount: 300, mode: 'bank', branchId: branch.id }, auth)).status).toBe(201);
      expect((await call('POST', `/purchases/suppliers/${balaji}/payments`, { amount: 70, mode: 'cash' }, auth)).status).toBe(201);
      expect((await call('POST', `/purchases/suppliers/${balaji}/payments`, { amount: 70, mode: 'cash', branchId: randomUUID() }, auth)).status).toBe(404);
      const rent = randomUUID(), tea = randomUUID();
      expect([(await spend({ id: rent })).status, (await spend({ id: rent })).status, (await spend({ id: rent, amount: 1 })).json['code']]).toEqual([201, 201, 'ENTRY_EXISTS']);
      expect((await spend({ id: tea, category: 'tea', amount: 40.5, mode: 'cash' })).status).toBe(201);
      const first = (await read()).json;
      expect(modes(first)).toEqual({ cash: [1_550, 1_110.5], upi: [50, 0], bank: [0, 5_300] });
      expect(first['trade']).toEqual({ sold: 2_000, returned: 1_000, onKadan: 600, bought: 0, sentBack: 0 });
      // What came late is in it.
      expect(await send(held)).toEqual(['applied']);
      expect(modes((await read()).json)).toMatchObject({ upi: [1_050, 0] });

      // Cancelled with a reason, once; it stays to be seen.
      expect(((await call('POST', `/ledger/expenses/${tea}/cancel`, { reason: '' }, auth)).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['reason']);
      expect([(await call('POST', `/ledger/expenses/${tea}/cancel`, { reason: 'Entered twice' }, auth)).status, (await call('POST', `/ledger/expenses/${tea}/cancel`, { reason: 'Entered twice' }, auth)).json['code'], (await spend({ id: tea, category: 'tea', amount: 40.5, mode: 'cash' })).json['code']]).toEqual([200, 'EXPENSE_CANCELLED', 'ENTRY_EXISTS']);

      // The drawer: in no sum until somebody says what it was for, and then once.
      const moves = ((await read()).json['moves'] as Json[]);
      expect(moves.map((m) => [m['reason'], m['amount'], m['counter'], m['by'], m['setAside']])).toEqual([['Milk', -150, 'K1', 'Anbu', false], ['To the bank', -500, 'K1', 'Anbu', false], ['Change', 200, 'K1', 'Anbu', false]]);
      const [milk, bank, change] = moves.map((m) => ({ shiftId: m['shiftId'], line: m['line'] }));
      const milkId = randomUUID();
      expect([(await spend({ id: milkId, category: 'tea', move: milk, amount: 9_999 })).status, (await spend({ category: 'tea', move: milk })).json['code'], (await spend({ category: 'tea', move: change })).json['code'], (await spend({ category: 'tea', move: { ...milk, line: 99 } })).status]).toEqual([201, 'MOVE_TAKEN', 'MOVE_IN', 404]);
      expect((await call('POST', '/ledger/moves/set-aside', bank, auth)).status).toBe(200);
      const book = (await read()).json;
      expect(modes(book)).toEqual({ cash: [1_550, 1_220], upi: [1_050, 0], bank: [0, 5_300] });
      expect((book['moves'] as Json[]).map((m) => [m['reason'], m['setAside']])).toEqual([['To the bank', true], ['Change', false]]);
      expect(book['month']).toEqual([{ category: 'rent', amount: 5_000 }, { category: 'tea', amount: 150 }]);
      expect((book['entries'] as Json[]).filter((e) => e['kind'] === 'expense').map((e) => [e['category'], e['amount'], e['note'], e['fromDrawer'], e['cancelled']]).sort()).toEqual([['rent', -5_000, null, false, null], ['tea', -150, 'Milk', true, null], ['tea', -40.5, null, false, 'Entered twice']]);
      // Every line of money but the expenses; what was sold on kadan is no money yet.
      expect((book['entries'] as Json[]).filter((e) => e['kind'] !== 'expense').map((e) => [e['kind'], e['mode'], e['amount'], e['count'], e['who']])).toEqual([['sale', 'cash', 1_400, 2, null], ['sale', 'upi', 1_000, 1, null], ['return', 'cash', -1_000, 1, null], ['kadan', 'cash', 150, null, 'Selvi'], ['kadan', 'upi', 50, null, 'Selvi'], ['supplier', 'bank', -300, null, 'Balaji'], ['supplier', 'cash', -70, null, 'Balaji']]);
      expect(book['elsewhere']).toEqual({ count: 0, amount: 0 });
      // Of one branch: without the two payments that name none, which are told.
      const one = (await read(`&branchId=${branch.id}`)).json;
      expect([modes(one), one['elsewhere']]).toEqual([{ cash: [1_550, 1_150], upi: [1_000, 0], bank: [0, 5_300] }, { count: 2, amount: -20 }]);
      // A cancelled expense gives the money of the drawer back to be said again.
      await call('POST', `/ledger/expenses/${milkId}/cancel`, { reason: 'Not tea' }, auth);
      expect((await spend({ category: 'other', move: milk })).status).toBe(400);
      expect((await spend({ category: 'packing', move: milk })).status).toBe(201);
      expect(modes((await read()).json)).toMatchObject({ cash: [1_550, 1_220] });

      const refused = async (over: Json) => ((await spend(over)).json['errors'] as Json[]).map((e) => e['field']);
      expect([await refused({ amount: 0 }), await refused({ amount: 1.234 }), await refused({ mode: 'barter' }), await refused({ category: 'x' }), await refused({ category: 'other' }), await refused({ date: addDays(today, 1) })]).toEqual([['amount'], ['amount'], ['mode'], ['category'], ['note'], ['date']]);

      const excel = await call('POST', `/ledger/day-book/excel?month=${today.slice(0, 7)}`, {}, auth);
      expect([excel.status, excel.json['name']]).toEqual([200, `Day-book-${today.slice(0, 7)}.xlsx`]);
      const parts = unzipped(Buffer.from(String(excel.json['base64']), 'base64'));
      expect([...parts['xl/worksheets/sheet1.xml'].matchAll(/<v>(.*?)<\/v>/g)].map((m) => m[1])).toEqual(['1550.00', '1220.00', '1050.00', '0.00', '0.00', '5300.00', '2600.00', '6520.00', '5150.00']);

      const may: Record<string, number[]> = { manager: [200, 201, 403], accountant: [200, 403, 200], cashier: [403, 403, 403] };
      for (const [i, role] of Object.keys(may).entries()) {
        expect((await call('POST', '/users', { name: role, phone: `9${alt}${i + 1}`, role }, auth)).status).toBe(201);
        const theirs = { authorization: `Bearer ${(await signIn(`9${alt}${i + 1}`)).token}`, 'x-org-id': orgId };
        expect([(await read('', theirs)).status, (await spend({ amount: 1 }, theirs)).status, (await call('POST', '/ledger/day-book/excel', {}, theirs)).status], role).toEqual(may[role]);
      }
      const stranger = { authorization: `Bearer ${(await signIn(`9${alt}5`)).token}` };
      await call('POST', '/organisations', { legalName: 'Other', tradeName: 'Other', gstScheme: 'unregistered', ownerName: 'X' }, stranger);
      expect((await read('', stranger)).json).toMatchObject({ entries: [], moves: [], byMode: [] });
      expect([(await call('POST', `/ledger/expenses/${rent}/cancel`, { reason: 'Mine now' }, stranger)).status, (await call('POST', '/ledger/moves/set-aside', bank, stranger)).status, (await spend({}, stranger)).status, (await read('', device)).status]).toEqual([404, 404, 404, 403]);
      const handle = createDb(process.env['DATABASE_URL'] as string, { max: 1 });
      try {
        await expect(withTenant(handle.db, { orgId }, (tx) => tx.execute(sql`UPDATE ledger.expense SET amount = 1 WHERE id = ${rent}`))).rejects.toThrow();
        await expect(withTenant(handle.db, { orgId }, (tx) => tx.execute(sql`DELETE FROM ledger.expense WHERE id = ${rent}`))).rejects.toThrow();
      } finally {
        await handle.close();
      }
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('works out the profit of a month from what the goods had cost when they were sold, whatever they cost later (ADR-041, WSO-065, AC-FIN-004)', async () => {
    const alt = String((Number(suffix) + 93) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    await call('POST', '/organisations', { legalName: 'Margin Stores', tradeName: 'Margin Stores', gstScheme: 'regular', gstin: '33AAAAA0000A1Z0', ownerName: 'Devi' }, auth);
    const orgId = ((await call('GET', '/organisations/current', undefined, auth)).json['organisation'] as Json)['id'] as string;
    const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
    const created = await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, auth);
    const device = { authorization: `Device ${(await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
    const today = todayInIndia(), month = today.slice(0, 7);
    const item = async (name: string, tax_class: string, over: object = {}) => {
      const made = await call('POST', '/catalogue/products', { name, selling_price: 118, tax_class, hsn_code: '1512', ...over }, auth);
      expect(made.status, JSON.stringify(made.json)).toBe(201);
      return { product: made.json['id'] as string, id: (made.json['variant'] as Json)['id'] as string, rate: tax_class === 'NIL' ? 0 : 18 };
    };
    type Item = Awaited<ReturnType<typeof item>>;
    const [oil, rice, soap, milk, dal] = [await item('Oil', 'GST18'), await item('Rice', 'NIL'), await item('Soap', 'GST18'), await item('Milk', 'NIL', { track_batches: 'yes' }), await item('Dal', 'NIL')];
    const balaji = (await call('POST', '/purchases/suppliers', { name: 'Balaji', gstin: '33AABCB1234D1Z9' }, auth)).json['id'] as string;
    let bills = 0;
    const buy = async (of: Item, qty: number, unitCost: number, over: object = {}) => {
      const made = await call('POST', '/purchases/bills', { branchId: branch.id, supplierId: balaji, supplierInvoiceNo: `B-${++bills}`, billDate: today, lines: [{ variantId: of.id, qty, unitCost, ...over }] }, auth);
      expect(made.status, JSON.stringify(made.json)).toBe(201);
    };
    const room = resolve(__dirname, '../../../../tmp');
    mkdirSync(room, { recursive: true });
    const dir = mkdtempSync(join(room, 'api-profit-'));
    const shop = { name: 'Margin Stores', nameTa: null, address: 'x', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'regular' as const, gstin: '33AAAAA0000A1Z0', fssai: null, hsnDigits: 4 as const };
    const store = new CounterStore(join(dir, 'counter.db'), { branch: branch.invoicePrefix, counter: 'K1', roundToRupee: true, shop });
    const arrive = async () => {
      const waiting = store.waiting();
      const answers = (await call('POST', '/counter/messages', { messages: waiting }, device)).json['answers'] as Array<{ key: string; status: 'applied' }>;
      expect(new Set(answers.map((a) => a.status))).toEqual(new Set(['applied']));
      store.settle(answers);
    };
    const sell = async (of: Item, pieces: number, pricePaise = 11_800) => {
      const made = store.commit({ type: of.rate ? 'I' : 'B', billDate: today, lines: [{ variantId: of.id, name: 'x', nameTa: null, unit: 'PCS', hsnCode: '1512', qtyMilli: pieces * 1_000, pricePaise, mrpPaise: null, discountPaise: 0, ratePercent: of.rate, cessPercent: 0 }], payments: [{ mode: 'cash', amountPaise: pieces * pricePaise }], recipient: null });
      await arrive();
      return made;
    };
    const read = async (query = `month=${month}`, headers: Record<string, string> = auth) => call('GET', `/ledger/profit?${query}`, undefined, headers);
    const now = async () => (await read()).json['now'];
    try {
      // Three sold while a litre had cost 70, two after it had cost 80; one of the first comes back, spoilt.
      await buy(oil, 10, 70);
      const first = await sell(oil, 3);
      await buy(oil, 5, 80);
      await sell(oil, 2);
      store.takeBack({ billId: first.id, lines: [{ lineNo: 1, qtyMilli: 1_000 }], mode: 'cash', reason: 'Leaked', restock: false, recipient: { name: 'Mani', address: 'Karur', state: 'Tamil Nadu', stateCode: '33' } }, today);
      await arrive();
      expect(await now()).toEqual({ sales: 400, cost: 300, gross: 100, writtenOff: 70, expenses: 0, profit: 30 });
      // Of the batch that went, not of the one bought last; below cost; and with a cost nobody knows.
      await buy(milk, 5, 30, { batchNo: 'M1', expiryDate: addDays(today, 5) });
      await buy(milk, 5, 50, { batchNo: 'M2', expiryDate: addDays(today, 30) });
      await sell(milk, 1);
      await buy(soap, 5, 90);
      await sell(soap, 1, 5_900);
      await sell(rice, 1);
      // Thrown away at what it cost now; spent; and found at a count, which is no profit.
      const adjust = async (reason: string, quantity: number) => expect((await call('POST', '/inventory/adjustments', { branchId: branch.id, variantId: oil.id, reason, quantity }, auth)).status).toBe(201);
      await adjust('wastage', 1);
      await adjust('adjustment', 2);
      expect((await call('POST', '/ledger/expenses', { id: randomUUID(), branchId: branch.id, category: 'rent', amount: 100, mode: 'bank' }, auth)).status).toBe(201);
      const report = (await read()).json;
      expect(report['now']).toEqual({ sales: 686, cost: 420, gross: 266, writtenOff: 150, expenses: 100, profit: 16 });
      expect(report['before']).toEqual({ sales: 0, cost: 0, gross: 0, writtenOff: 0, expenses: 0, profit: 0 });
      expect(report).toMatchObject({ stockFound: 160, expenses: [{ category: 'rent', amount: 100 }], unknown: { sales: 118, items: [{ name: 'Rice' }] } });
      expect([(report['best'] as Json[]).map((i) => [i['name'], i['qty'], i['sales'], i['cost'], i['gross']]), (report['losing'] as Json[]).map((i) => [i['name'], i['gross']])]).toEqual([[['Rice', 1, 118, 0, 118], ['Oil', 4, 400, 300, 100], ['Milk', 1, 118, 30, 88]], [['Soap', -40]]]);
      // Dearer tomorrow: what was sold stays as it was. A cost said later counts for what had none.
      await buy(oil, 1, 95);
      expect(await now()).toEqual(report['now']);
      expect((await call('PATCH', `/catalogue/products/${rice.product}`, { cost_price: 60 }, auth)).status).toBe(200);
      expect((await read()).json).toMatchObject({ now: { cost: 480, profit: -44 }, unknown: { sales: 0, items: [] } });

      // Whatever is bought and sold in whatever order: sales less the cost of the day.
      let seed = Number(suffix) || 1, cost = 0, sold = 0, spentOn = 0;
      const pick = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
      for (let i = 0; i < 24; i++) {
        if (i === 0 || pick(3) === 0) { cost = 40 + pick(60); await buy(dal, 1 + pick(5), cost); }
        else { const n = 1 + pick(4); await sell(dal, n); sold += 118 * n; spentOn += cost * n; }
      }
      expect((await read()).json['now']).toEqual({ sales: 686 + sold, cost: 480 + spentOn, gross: 206 + sold - spentOn, writtenOff: 150, expenses: 100, profit: -44 + sold - spentOn });

      const excel = await call('POST', `/ledger/profit/excel?month=${month}`, {}, auth);
      expect([excel.status, excel.json['name']]).toEqual([200, `Profit-${month}.xlsx`]);
      const values = [...unzipped(Buffer.from(String(excel.json['base64']), 'base64'))['xl/worksheets/sheet1.xml'].matchAll(/<v>(.*?)<\/v>/g)].map((m) => m[1]);
      expect(values.slice(-2)).toEqual([(-44 + sold - spentOn).toFixed(2), (-44 + sold - spentOn).toFixed(2)]);

      expect([(await read('month=2999-01')).status, (await read('month=x')).status, (await read(`month=${month}&branchId=${randomUUID()}`)).status]).toEqual([400, 400, 200]);
      const may: Record<string, number[]> = { manager: [200, 403], accountant: [200, 200], cashier: [403, 403] };
      for (const [i, role] of Object.keys(may).entries()) {
        expect((await call('POST', '/users', { name: role, phone: `9${alt}${i + 1}`, role }, auth)).status).toBe(201);
        const theirs = { authorization: `Bearer ${(await signIn(`9${alt}${i + 1}`)).token}`, 'x-org-id': orgId };
        expect([(await read(undefined, theirs)).status, (await call('POST', '/ledger/profit/excel', {}, theirs)).status], role).toEqual(may[role]);
      }
      const stranger = { authorization: `Bearer ${(await signIn(`9${alt}5`)).token}` };
      await call('POST', '/organisations', { legalName: 'Other', tradeName: 'Other', gstScheme: 'unregistered', ownerName: 'X' }, stranger);
      expect((await read(undefined, stranger)).json).toMatchObject({ now: { sales: 0, cost: 0, profit: 0 }, best: [], losing: [] });
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('gives a shop its own website: written, looked at, published under its own host, never another shop\'s, and closed with its demo (ADR-049, WSO-073, AC-STORE-001)', async () => {
    const shopOf = async (n: string, name: string) => {
      const auth = { authorization: `Bearer ${(await signIn(`9${String((Number(suffix) + Number(n)) % 100_000_000).padStart(8, '0')}3`)).token}` };
      const made = await call('POST', '/organisations', { legalName: name, tradeName: name, gstScheme: 'unregistered', ownerName: 'Devi', defaultLanguage: 'en' }, auth);
      expect(made.status, JSON.stringify(made.json)).toBe(201);
      return { auth, orgId: (made.json['organisation'] as Json)['id'] as string };
    };
    const a = await shopOf('71', 'Site One');
    const b = await shopOf('72', 'Site Two');
    const slug = `site-${suffix}`;
    const visit = async (host: string, page = 'root') => {
      const r = await app.inject({ method: 'GET', url: `/api/v1/site-page/${page}`, headers: { host } });
      return { status: r.statusCode, body: r.body, headers: r.headers };
    };
    const host = `${slug}.sites.test`;

    // Before anything is saved: what the shop has told already, nothing made public.
    const first = await call('GET', '/site', undefined, a.auth);
    expect(first.json).toMatchObject({ zone: 'sites.test', slug: 'site-one', saved: false, publishedAt: null, demo: true, details: { name: 'Site One', lang: 'en', phone: null, whatsapp: null }, items: { shown: 0, all: 0, keptOff: 0 } });
    expect((await call('POST', '/site/publish', {}, a.auth)).json['code']).toBe('SITE_NOT_READY');

    for (const [name, price] of [['Rice', 60], ['Secret Stock', 999]] as const) expect((await call('POST', '/catalogue/products', { name, selling_price: price, cost_price: 41.37, tax_class: 'NIL' }, a.auth)).status).toBe(201);
    const list = (await call('GET', '/site/items', undefined, a.auth)).json['items'] as Array<{ id: string; name: string; shown: boolean }>;
    expect(list.map((i) => [i.name, i.shown])).toEqual([['Rice', false], ['Secret Stock', false]]);
    const rice = list[0].id;
    expect((await call('PUT', '/site/items', { shown: true, ids: [rice] }, a.auth)).json).toEqual({ shown: 1, all: 2, keptOff: 0 });
    // Another shop's items are not there to be shown.
    expect((await call('PUT', '/site/items', { shown: false, ids: [rice] }, b.auth)).json).toEqual({ shown: 0, all: 0, keptOff: 0 });
    expect((await call('GET', '/site/items?q=%25', undefined, a.auth)).json['items']).toEqual([]);

    const details = { ...(first.json['details'] as Json), address: null };
    expect((await call('PUT', '/site', { slug: 'www', details: { ...details, name: '' } }, a.auth)).json['errors']).toMatchObject([{ field: 'name' }, { field: 'slug' }]);
    expect((await call('PUT', '/site', { slug, details }, a.auth)).status).toBe(200);
    expect((await call('POST', '/site/publish', {}, a.auth)).json['code']).toBe('SITE_NO_CONTACT');
    expect((await call('PUT', '/site', { slug, details: { ...details, phone: '04522345678' } }, a.auth)).json).toMatchObject({ slug, saved: true });
    expect((await call('GET', '/site/preview?lang=ta', undefined, a.auth)).json['html']).toContain('Rice');
    // Saved and not published: a visitor finds nothing.
    expect((await visit(host)).status).toBe(404);
    expect((await call('PUT', '/site', { slug, details }, b.auth)).json['code']).toBe('SITE_ADDRESS_TAKEN');

    expect((await call('POST', '/site/publish', {}, a.auth)).json).toMatchObject({ changed: false, publishedAt: expect.any(String) });
    const seen = await visit(host);
    expect(seen.status).toBe(200);
    expect(seen.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(seen.headers['cache-control']).toBe('public, max-age=60');
    expect(String(seen.headers['content-security-policy'])).toContain("default-src 'none'");
    expect(seen.headers['set-cookie']).toBeUndefined();
    expect(seen.body).toContain('Rice');
    expect(seen.body).toContain('₹60 / ');
    for (const hidden of ['Secret Stock', '41.37', a.orgId, rice]) expect(seen.body).not.toContain(hidden);
    // A demo is not for search engines.
    expect(seen.body).toContain('noindex');
    expect((await visit(host, 'ta')).status).toBe(200);
    for (const [h, page] of [[host, 'en'], [host, 'none'], ['nobody.sites.test', 'root'], ['one.webshopify.in', 'root'], ['localhost', 'root']]) expect([h, page, (await visit(h, page)).status]).toEqual([h, page, 404]);

    // A price follows by itself; words wait for the next publishing; the address stays.
    expect((await call('PATCH', `/catalogue/products/${rice}`, { selling_price: 64 }, a.auth)).status).toBe(200);
    expect((await call('PUT', '/site', { slug, details: { ...details, phone: '04522345678', about: 'New words' } }, a.auth)).json['changed']).toBe(true);
    const later = (await visit(host)).body;
    expect(later).toContain('₹64 / ');
    expect(later).not.toContain('New words');
    expect((await call('PUT', '/site', { slug: `${slug}-x`, details }, a.auth)).json['code']).toBe('SITE_ADDRESS_STAYS');

    // What the law keeps off: refused by itself, left out of "all", and gone from the page when an item becomes one (ADR-050).
    expect((await call('POST', '/catalogue/products', { name: 'Item 7', hsn: '240220', selling_price: 10, tax_class: 'NIL' }, a.auth)).status).toBe(201);
    const smoke = ((await call('GET', '/site/items?q=Item%207', undefined, a.auth)).json['items'] as Array<{ id: string; keptOff: string }>)[0];
    expect(smoke.keptOff).toBe('tobacco');
    expect((await call('PUT', '/site/items', { shown: true, ids: [rice, smoke.id] }, a.auth)).json).toMatchObject({ code: 'SITE_ITEM_KEPT_OFF', reason: 'tobacco' });
    expect((await call('PUT', '/site/items', { shown: true, all: true }, a.auth)).json).toEqual({ shown: 2, all: 3, keptOff: 1 });
    expect((await visit(host)).body).not.toContain('Item 7');
    expect((await call('PATCH', `/catalogue/products/${rice}`, { name: 'Beedi' }, a.auth)).status).toBe(200);
    expect((await visit(host)).body).not.toContain('Beedi');
    expect((await call('GET', '/site', undefined, a.auth)).json['items']).toEqual({ shown: 1, all: 3, keptOff: 2 });

    // In the database: a visitor's question sees the one address it names and no site; a shop sees only its own.
    const db = createDb(process.env['DATABASE_URL'] as string);
    try {
      const count = async (from: string, named?: string) =>
        withoutTenant(db.db, async (tx) => {
          if (named) await tx.execute(sql`SELECT set_config('app.site_slug', ${named}, true)`);
          return (await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM ${sql.raw(from)}`)).rows[0].n;
        });
      expect([await count('sites.address'), await count('sites.address', slug), await count('sites.site', slug)]).toEqual([0, 1, 0]);
      expect((await withTenant(db.db, { orgId: b.orgId }, (tx) => tx.execute(sql`SELECT 1 FROM sites.address`))).rows).toHaveLength(0);
    } finally {
      await db.close();
    }

    // The demo ends: the site closes with it. A paid shop's stays, and may be listed, also while its account is read-only.
    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    try {
      await owner.query(`UPDATE core.subscription SET period_start = now() - interval '6 days', period_end = now() - interval '1 day', access_until = now() - interval '1 day' WHERE org_id = $1`, [a.orgId]);
      expect((await visit(host)).status).toBe(404);
      await owner.query(`UPDATE core.subscription SET kind = 'paid', period = 'monthly' WHERE org_id = $1`, [a.orgId]);
      const paid = await visit(host);
      expect([paid.status, paid.body.includes('noindex')]).toEqual([200, false]);
      expect(paid.body).toContain('<a href="/en/report" rel="nofollow">Report this website</a>');
      // Taken down by the platform (ADR-053): nothing for a visitor, the reason for the shop, and no way to publish around it.
      await owner.query(`UPDATE sites.site SET blocked_at = now(), blocked_reason = 'Pictures of others' WHERE org_id = $1`, [a.orgId]);
      await owner.query(`UPDATE core.subscription SET period_end = now() + interval '9 days', access_until = now() + interval '9 days' WHERE org_id = $1`, [a.orgId]);
      expect((await visit(host)).status).toBe(404);
      expect((await call('GET', '/site', undefined, a.auth)).json['blocked']).toBe('Pictures of others');
      expect((await call('POST', '/site/publish', {}, a.auth)).json['code']).toBe('SITE_BLOCKED');
      expect((await call('PUT', '/site', { slug, details: { ...details, phone: '04522345678' } }, a.auth)).json).toMatchObject({ saved: true, blocked: 'Pictures of others' });
      await owner.query(`UPDATE sites.site SET blocked_at = NULL, blocked_reason = NULL WHERE org_id = $1`, [a.orgId]);
      await owner.query(`UPDATE core.subscription SET period_end = now() - interval '1 day', access_until = now() - interval '1 day' WHERE org_id = $1`, [a.orgId]);
      expect((await visit(host)).status).toBe(200);
      expect((await call('POST', '/site/publish', {}, a.auth)).status).toBe(403);
      // Taking it down always works.
      expect((await call('POST', '/site/unpublish', {}, a.auth)).json).toMatchObject({ publishedAt: null, slug });
      expect((await visit(host)).status).toBe(404);
    } finally {
      await owner.end();
    }
  });

  it('tells another program of the tile who somebody is and whether they may, and nobody anything about others (ADR-054)', async () => {
    const auth = { authorization: `Bearer ${(await signIn(`9${String((Number(suffix) + 75) % 100_000_000).padStart(8, '0')}5`)).token}` };
    const orgId = ((await call('POST', '/organisations', { legalName: 'May', tradeName: 'May', gstScheme: 'unregistered', ownerName: 'Devi' }, auth)).json['organisation'] as Json)['id'] as string;
    const ask = (method: 'GET' | 'POST', of: string, headers: Record<string, string>) => call(method, `/may?do=${of}`, undefined, headers);
    expect((await ask('GET', 'sites.site.manage', auth)).json).toEqual({ orgId, userId: expect.any(String) });
    expect((await ask('POST', 'sites.site.manage', auth)).status).toBe(200);
    expect((await ask('GET', 'sites.site.manage', {})).status).toBe(401);
    expect((await ask('GET', 'sites.site.manage', { ...auth, 'x-org-id': '00000000-0000-4000-8000-000000000000' })).status).toBe(403);
    expect((await ask('GET', "x'; DROP", auth)).status).toBe(400);
    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    try {
      await owner.query(`UPDATE core.subscription SET period_start = now() - interval '6 days', period_end = now() - interval '1 day', access_until = now() - interval '1 day' WHERE org_id = $1`, [orgId]);
      expect([(await ask('GET', 'sites.site.manage', auth)).status, (await ask('POST', 'sites.site.manage', auth)).json['code']]).toEqual([200, 'ACCOUNT_READ_ONLY']);
      await owner.query(`UPDATE core.membership SET role = 'cashier' WHERE org_id = $1`, [orgId]);
      expect((await ask('GET', 'sites.site.manage', auth)).status).toBe(403);
    } finally {
      await owner.end();
    }
  });

  it('puts pictures on a shop\'s website: made small, seen under its own host only, gone with the item or the site, and taken away with all data (ADR-051, ADR-054)', async () => {
    const shopOf = async (n: number, name: string) => {
      const auth = { authorization: `Bearer ${(await signIn(`9${String((Number(suffix) + n) % 100_000_000).padStart(8, '0')}4`)).token}` };
      const made = await call('POST', '/organisations', { legalName: name, tradeName: name, gstScheme: 'unregistered', ownerName: 'Devi', defaultLanguage: 'en' }, auth);
      return { auth, orgId: (made.json['organisation'] as Json)['id'] as string };
    };
    const [a, b] = [await shopOf(73, 'Picture One'), await shopOf(74, 'Picture Two')];
    const put = async (path: string, file: Buffer, auth: Record<string, string>, type = 'image/png') => {
      const r = await app.inject({ method: 'PUT', url: `/api/v1${path}`, payload: file, headers: { ...auth, 'content-type': type } });
      return { status: r.statusCode, json: JSON.parse(r.body) as Json };
    };
    const item = async (name: string, hsn?: string) => (await call('POST', '/catalogue/products', { name, selling_price: 60, tax_class: 'NIL', ...(hsn ? { hsn } : {}) }, a.auth)).json['id'] as string;
    const [rice, dal, smoke] = [await item('Rice'), await item('Dal'), await item('Smoke', '2402')];
    const slug = `pics-${suffix}`, host = `${slug}.sites.test`;
    const get = async (h: string, page: string) => app.inject({ method: 'GET', url: `/api/v1/site-page/${page}`, headers: { host: h } });
    const red = png(900, 600, [200, 30, 30]);

    // What is no picture, too much, of another shop, or may not be shown.
    expect((await put('/site/picture', Buffer.from('<svg onload=alert(1)>'), a.auth)).json['code']).toBe('PICTURE_UNKNOWN');
    expect((await put('/site/picture', Buffer.alloc(2 * 1024 * 1024 + 1), a.auth)).status).toBe(413);
    expect((await put('/site/picture', Buffer.from('{}'), a.auth, 'application/json')).json['code']).toBe('PICTURE_UNKNOWN');
    expect((await put('/site/picture', red, {})).status).toBe(401);

    expect((await put('/site/picture', red, a.auth)).json['picture']).toMatch(/^data:image\/webp;base64,/);
    // Several at once: each waits its turn and none is lost.
    expect((await Promise.all([1, 2, 3, 4, 5].map(() => put('/site/picture', red, a.auth)))).map((m) => m.status)).toEqual([200, 200, 200, 200, 200]);
    await call('PUT', '/site/items', { shown: true, all: true }, a.auth);
    const details = (await call('GET', '/site', undefined, a.auth)).json['details'] as Json;
    await call('PUT', '/site', { slug, details: { ...details, phone: '04522345678' } }, a.auth);
    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    try {
      // Those of items are added by the engine (ADR-054); here they are put where it puts them. Rice has two, and one that may not be shown has one.
      const add = (id: string, position: number) => owner.query(`INSERT INTO sites.picture (org_id, product_id, position, key, width, height, tiny, small, large) SELECT org_id, $2, $3::int, replace(gen_random_uuid()::text, '-', ''), 320, 213, tiny, small, CASE WHEN $3::int = 1 THEN large END FROM sites.picture WHERE org_id = $1 AND product_id IS NULL`, [a.orgId, id, position]);
      for (const [id, at] of [[rice, 1], [rice, 0], [dal, 0], [smoke, 0]] as const) await add(id, at);
      const preview = (await call('GET', '/site/preview', undefined, a.auth)).json['html'] as string;
      expect(preview.match(/src="data:image\/webp/g)).toHaveLength(3);
      expect(preview).not.toContain('/p/');
      const { rows } = await owner.query<{ product_id: string | null; key: string; width: number; height: number }>('SELECT product_id, key, width, height FROM sites.picture WHERE org_id = $1 ORDER BY position', [a.orgId]);
      expect(rows).toHaveLength(5);
      const keyOf = (id: string | null) => rows.find((r) => r.product_id === id) as (typeof rows)[number];
      expect([keyOf(null).width, keyOf(null).height, keyOf(rice).width, keyOf(rice).height]).toEqual([900, 600, 320, 213]);
      const at = (id: string | null, size = 's') => `p/${keyOf(id).key}-${size}`;
      // Nothing before the site is published.
      expect((await get(host, at(null))).statusCode).toBe(404);
      await call('POST', '/site/publish', {}, a.auth);
      const html = (await get(host, 'root')).body;
      expect(html).toContain(`src="/p/${keyOf(null).key}-s.webp"`);
      expect(html).toContain(`src="/p/${keyOf(rice).key}-s.webp"`);
      const seen = await get(host, at(null, 'l'));
      expect([seen.statusCode, seen.headers['content-type'], seen.headers['cache-control'], seen.rawPayload.toString('latin1', 8, 12)]).toEqual([200, 'image/webp', 'public, max-age=86400, immutable', 'WEBP']);
      // An item's own page, as the engine asks for it: by any of its pictures, in order, and nothing a visitor may not know.
      const second = rows.find((r) => r.product_id === rice && r.key !== keyOf(rice).key) as (typeof rows)[number];
      expect(html).toContain(`<a class="own" href="/en/item/${keyOf(rice).key}">`);
      const itemPage = await get(host, `item/en/${second.key}`);
      expect(JSON.parse(itemPage.body)).toEqual({
        lang: 'en', shop: 'Picture One', name: 'Rice', price: expect.stringContaining('₹60 / '), mrp: null, taxes: 'Prices include all taxes.', ask: null, back: '/',
        pictures: [{ small: `/p/${keyOf(rice).key}-s.webp`, large: null, width: 320, height: 213 }, { small: `/p/${second.key}-s.webp`, large: `/p/${second.key}-l.webp`, width: 320, height: 213 }],
      });
      for (const [h, p] of [[host, `item/en/${keyOf(smoke).key}`], [host, `item/en/${keyOf(null).key}`], [host, `item/hi/${second.key}`], ['localhost', `item/en/${second.key}`]]) expect([h, p, (await get(h, p)).statusCode]).toEqual([h, p, 404]);
      // An item's older picture has no large one; no other host, and no other name, has any.
      for (const [h, p] of [[host, at(rice, 'l')], [host, 'p/x'], [host, `p/${'0'.repeat(32)}-s`], ['nobody.sites.test', at(null)], ['localhost', at(null)]]) expect([h, p, (await get(h, p)).statusCode]).toEqual([h, p, 404]);
      // Hidden, or become something that may not be shown: its picture goes too.
      await call('PUT', '/site/items', { shown: false, ids: [dal] }, a.auth);
      expect((await get(host, at(dal))).statusCode).toBe(404);
      await call('PATCH', `/catalogue/products/${rice}`, { name: 'Beedi' }, a.auth);
      expect((await get(host, at(rice))).statusCode).toBe(404);
      expect((await get(host, `item/en/${second.key}`)).statusCode).toBe(404);

      // All data to take away: the pictures as files.
      const ticket = (await call('POST', '/exports', {}, a.auth)).json['ticket'];
      const zip = unzipped((await app.inject({ method: 'POST', url: '/api/v1/exports/file', payload: { ticket } as Json })).rawPayload);
      const listed = JSON.parse(zip['json/sites.picture.json']) as Array<{ id: string; tiny?: unknown }>;
      expect(listed).toHaveLength(5);
      for (const p of listed) expect([p.tiny, zip[`pictures/${p.id}.webp`].slice(8, 12)]).toEqual([undefined, 'WEBP']);

      expect((await call('DELETE', '/site/picture', undefined, a.auth)).json).toEqual({ picture: null });
      expect((await get(host, at(null))).statusCode).toBe(404);
      await call('POST', '/site/unpublish', {}, a.auth);
      expect((await get(host, at(dal))).statusCode).toBe(404);
    } finally {
      await owner.end();
    }
  });

  it('says what can be ordered on a website and what it comes to, only while the shop takes orders (ADR-055, WSO-079)', async () => {
    const auth = { authorization: `Bearer ${(await signIn(`9${String((Number(suffix) + 76) % 100_000_000).padStart(8, '0')}6`)).token}` };
    const orgId = ((await call('POST', '/organisations', { legalName: 'Orders', tradeName: 'Orders', gstScheme: 'unregistered', ownerName: 'Devi', defaultLanguage: 'en' }, auth)).json['organisation'] as Json)['id'] as string;
    const make = async (name: string, unit: string, price: number, more: Json = {}) => ((await call('POST', '/catalogue/products', { name, unit, selling_price: price, tax_class: 'GST5', ...more }, auth)).json['variant'] as Json)['id'] as string;
    const [rice, soap, smoke] = [await make('Rice', 'KG', 62.5, { name_ta: 'அரிசி' }), await make('Soap', 'PCS', 40), await make('Smoke', 'PCS', 10, { hsn: '2402' })];
    await call('PUT', '/site/items', { shown: true, all: true }, auth);
    const host = `orders-${suffix}.sites.test`;
    const details = (await call('GET', '/site', undefined, auth)).json['details'] as Json;
    await call('PUT', '/site', { slug: `orders-${suffix}`, details: { ...details, phone: '04522345678' } }, auth);
    await call('POST', '/site/publish', {}, auth);
    const goods = (lang = 'en') => call('GET', `/site-page/goods/${lang}`, undefined, { host });
    const price = (lines: unknown, lang = 'en') => call('POST', `/site-page/price/${lang}`, { lines }, { host });
    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    try {
      const page = async () => (await app.inject({ method: 'GET', url: '/api/v1/site-page/root', headers: { host } })).body;
      expect([(await goods()).status, (await price([])).status, (await page()).includes('/en/order')]).toEqual([404, 404, false]);
      await owner.query('UPDATE sites.site SET orders_open = true WHERE org_id = $1', [orgId]);
      expect(await page()).toContain('<a class="act main" href="/en/order" rel="nofollow">Order</a>');
      // Goods kept off are not among them.
      expect((await goods()).json['items']).toEqual([
        { id: rice, name: 'Rice', group: 'Other', price: '₹62.50 / Kilogram', unit: 'Kilogram', step: '0.05' },
        { id: soap, name: 'Soap', group: 'Other', price: '₹40 / Piece', unit: 'Piece', step: '1' },
      ]);
      // As a bill would be: 1.333 kg at 62.50 is 83.31, to the paisa; empty and zero are not ordered.
      const priced = (await price([{ id: rice, qty: '1.333' }, { id: soap, qty: '3' }, { id: smoke, qty: '' }, { id: soap, qty: '0' }], 'ta')).json;
      expect(priced).toMatchObject({ problem: null, total: '203.31', shownTotal: '₹203.31', lines: [{ id: rice, qty: '1.333', price: '62.50', total: '83.31', shown: { name: 'அரிசி', qty: '1.333 கிலோ', total: '₹83.31' } }, { id: soap, qty: '3', total: '120.00' }] });
      const billed = billTotals([{ variantId: rice, name: '', nameTa: null, unit: '', hsnCode: null, qtyMilli: 1333, pricePaise: 6250, mrpPaise: null, discountPaise: 0, ratePercent: 5, cessPercent: 0 }], false);
      expect((priced['lines'] as Json[])[0]['total']).toBe((billed.grandPaise / 100).toFixed(2));
      for (const [lines, problem] of [[[], 'EMPTY'], [[{ id: soap, qty: '0.5' }], 'QTY'], [[{ id: rice, qty: '-1' }], 'QTY'], [[{ id: rice, qty: '1e3' }], 'QTY'], [[{ id: rice, qty: '1.0005' }], 'QTY'], [[{ id: smoke, qty: '1' }], 'GONE'], [[{ id: 'x', qty: '1' }], 'GONE']] as const) expect([problem, (await price(lines)).json['problem']]).toEqual([problem, problem]);
      expect((await call('GET', '/dashboard', undefined, auth)).json['orders']).toEqual({ waiting: 0, taken: 0 });
      // An account that has run out takes none, though the site of a paid one still stands.
      await owner.query(`UPDATE core.subscription SET kind = 'paid', period = 'monthly', period_start = now() - interval '40 days', period_end = now() - interval '1 day', access_until = now() - interval '1 day' WHERE org_id = $1`, [orgId]);
      expect([(await goods()).status, (await page()).includes('/en/order')]).toEqual([404, false]);
    } finally {
      await owner.end();
    }
  });

  it('sums up today for the first page in one answer: takings, how they were paid, what sold most, what runs out, kadan; to each role its part (ADR-048, WSO-072, AC-ANA-001)', async () => {
    const alt = String((Number(suffix) + 89) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    const orgId = ((await call('POST', '/organisations', { legalName: 'First Page', tradeName: 'First Page', gstScheme: 'unregistered', ownerName: 'Devi' }, auth)).json['organisation'] as Json)['id'] as string;
    const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
    const created = await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, auth);
    const device = { authorization: `Device ${(await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
    const look = async (headers: Record<string, string> = auth, of = '') => call('GET', `/dashboard${of}`, undefined, headers);
    expect((await look()).json).toMatchObject({ day: todayInIndia(), started: false, sales: { bills: 0, amount: 0, returned: { notes: 0, amount: 0 }, byMode: [], weekAgo: null, top: [] }, stock: { low: 0, negative: 0, items: [] }, kadan: { customers: 0, amount: 0 } });
    const ids: Record<string, string> = {};
    for (const [name, price, level, have] of [['Rice', 60, 10, 12], ['Oil', 150, 5, 20], ['Soap', 30, 4, 0], ['Salt', 20, null, 3], ['Tea', 90, 0, 0], ['Sugar', 45, 6, 6], ['Dal', 110, 2, 9]] as const) {
      const made = await call('POST', '/catalogue/products', { name, name_ta: name === 'Rice' ? 'அரிசி' : null, selling_price: price, tax_class: 'NIL', ...(level === null ? {} : { reorder_level: level }) }, auth);
      expect(made.status, JSON.stringify(made.json)).toBe(201);
      ids[name] = (made.json['variant'] as Json)['id'] as string;
      if (have) expect((await call('POST', '/inventory/adjustments', { branchId: branch.id, variantId: ids[name], reason: 'opening', quantity: have }, auth)).status).toBe(201);
    }
    const customer = randomUUID();
    expect((await call('POST', '/customers', { id: customer, name: 'Selvi', openingBalance: 200 }, auth)).status).toBe(201);
    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    const room = resolve(__dirname, '../../../../tmp');
    mkdirSync(room, { recursive: true });
    const dir = mkdtempSync(join(room, 'api-first-'));
    const shop = { name: 'First Page', nameTa: null, address: 'x', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'unregistered' as const, gstin: null, fssai: null, hsnDigits: 4 as const };
    const store = new CounterStore(join(dir, 'counter.db'), { branch: branch.invoicePrefix, counter: 'K1', roundToRupee: true, shop });
    const today = todayInIndia();
    const send = async () => {
      const answers = (await call('POST', '/counter/messages', { messages: store.waiting() }, device)).json['answers'] as Array<{ key: string; status: 'applied' }>;
      expect(new Set(answers.map((a) => a.status))).toEqual(new Set(['applied']));
      store.settle(answers);
    };
    const sell = async (what: Array<[string, number, number]>, paid: Array<{ mode: 'cash' | 'upi' | 'card'; amountPaise: number }>, day = today, at = new Date()) => {
      const made = store.commit({ type: 'S', billDate: day, lines: what.map(([name, pieces, price]) => ({ variantId: ids[name], name, nameTa: null, unit: 'PCS', hsnCode: null, qtyMilli: pieces * 1_000, pricePaise: price * 100, mrpPaise: null, discountPaise: 0, ratePercent: 0, cessPercent: 0 })), payments: paid }, at);
      await send();
      return made;
    };
    try {
      expect((await call('POST', '/counter/hello', {}, device)).status).toBe(200);
      const first = await sell([['Rice', 5, 60], ['Oil', 2, 150]], [{ mode: 'cash', amountPaise: 40_000 }, { mode: 'upi', amountPaise: 20_000 }]);
      await sell([['Oil', 1, 150], ['Salt', 4, 20]], [{ mode: 'card', amountPaise: 23_000 }]);
      expect((await look()).json).toMatchObject({
        started: true, sales: { bills: 2, amount: 830, byMode: [{ mode: 'cash', amount: 400 }, { mode: 'upi', amount: 200 }, { mode: 'card', amount: 230 }], silent: [], weekAgo: null, top: [{ name: 'Oil', qty: 3, amount: 450 }, { name: 'Rice', nameTa: 'அரிசி', qty: 5, amount: 300 }, { name: 'Salt', qty: 4, amount: 80 }] },
        // Rice fell to 7 of 10, Sugar is at its level, Soap and Tea are gone; Salt has no level and is below nothing.
        stock: { low: 4, negative: 1 }, kadan: { customers: 1, amount: 200 },
      });
      expect(((await look()).json['stock'] as { items: Json[] }).items.map((i) => [i['name'], i['onHand'], i['reorderLevel']])).toEqual([['Tea', 0, 0], ['Soap', 0, 4], ['Rice', 7, 10], ['Sugar', 6, 6]]);
      // As the lists it leads to have it.
      expect(((await call('GET', '/inventory/low-stock', undefined, auth)).json as unknown as Json[]).map((i) => i['name']).sort()).toEqual(['Rice', 'Soap', 'Sugar', 'Tea']);
      expect((await call('GET', '/sales/bills', undefined, auth)).json['totals']).toMatchObject({ bills: 2, grandTotal: 830 });
      // Oil comes back: it is off the best, and the takings stay as they were with what went back beside them.
      store.takeBack({ billId: first.id, lines: [{ lineNo: 2, qtyMilli: 2_000 }], mode: 'cash', reason: 'Leaked', restock: false, recipient: null }, today);
      await send();
      expect((await look()).json['sales']).toMatchObject({ bills: 2, amount: 830, returned: { notes: 1, amount: 300 }, top: [{ name: 'Rice', amount: 300 }, { name: 'Oil', qty: 1, amount: 150 }, { name: 'Salt' }] });
      // A week ago: one bill before this time of day and one after it.
      const past = (minutes: number) => new Date(Date.now() - 7 * 86_400_000 + minutes * 60_000);
      const lastWeek = addDays(today, -7);
      const bills = await owner.query(`SELECT id FROM sales.bill WHERE org_id = $1 ORDER BY made_at`, [orgId]);
      expect(bills.rowCount).toBe(2);
      await sell([['Dal', 1, 110]], [{ mode: 'cash', amountPaise: 11_000 }], lastWeek, past(-1));
      await sell([['Dal', 3, 110]], [{ mode: 'cash', amountPaise: 33_000 }], lastWeek, past(5));
      expect((await look()).json['sales']).toMatchObject({ bills: 2, amount: 830, weekAgo: 110 });
      await owner.query(`UPDATE core.terminal SET last_sync_at = now() - interval '1 hour' WHERE org_id = $1`, [orgId]);
      expect(((await look()).json['sales'] as { silent: Json[] }).silent).toMatchObject([{ code: 'K1' }]);

      expect([(await look(auth, `?branchId=${branch.id}`)).json['sales'], (await look(auth, '?branchId=x')).status]).toEqual([(await look()).json['sales'], 400]);
      const sees: Record<string, boolean[]> = { manager: [true, true, true], accountant: [true, true, true], cashier: [false, true, false], staff: [false, true, false] };
      for (const [i, role] of Object.keys(sees).entries()) {
        expect((await call('POST', '/users', { name: role, phone: `9${alt}${i + 1}`, role }, auth)).status).toBe(201);
        const theirs = await look({ authorization: `Bearer ${(await signIn(`9${alt}${i + 1}`)).token}`, 'x-org-id': orgId });
        expect(['sales', 'stock', 'kadan'].map((part) => theirs.json[part] !== null), role).toEqual(sees[role]);
      }
      const stranger = { authorization: `Bearer ${(await signIn(`9${alt}7`)).token}` };
      await call('POST', '/organisations', { legalName: 'Other', tradeName: 'Other', gstScheme: 'unregistered', ownerName: 'X' }, stranger);
      expect((await look(stranger)).json).toMatchObject({ sales: { bills: 0, amount: 0, weekAgo: null, top: [], silent: [] }, stock: { low: 0, negative: 0 }, kadan: { customers: 0, amount: 0 } });
      expect((await look({})).status).toBe(401);
    } finally {
      store.close();
      await owner.end();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('takes goods back at any counter of the shop: of a bill asked for by its number, once, into the stock of the branch they came to, and the counter that sold them hears of it (ADR-042, WSO-066, ISS-082)', async () => {
    const alt = String((Number(suffix) + 97) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    const orgId = ((await call('POST', '/organisations', { legalName: 'Two Doors', tradeName: 'Two Doors', gstScheme: 'unregistered', ownerName: 'Devi' }, auth)).json['organisation'] as Json)['id'] as string;
    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    const room = resolve(__dirname, '../../../../tmp');
    mkdirSync(room, { recursive: true });
    const dir = mkdtempSync(join(room, 'api-doors-'));
    const stores: CounterStore[] = [];
    try {
      // A demo has one counter at a branch; this shop bought room for more.
      expect((await owner.query(`UPDATE core.entitlement SET limit_value = 3 WHERE org_id = $1 AND feature = 'terminals_per_branch'`, [orgId])).rowCount).toBe(1);
      const first = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
      const made = await call('POST', '/branches', { name: 'East', code: 'EAST', invoicePrefix: 'EST', address: { line1: 'x', city: 'Karur' }, stateCode: '33' }, auth);
      expect(made.status, JSON.stringify(made.json)).toBe(201);
      const east = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[]).find((b) => b['id'] !== first.id)) as { id: string; invoicePrefix: string };
      const shop = { name: 'Two Doors', nameTa: null, address: 'x', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'unregistered' as const, gstin: null, fssai: null, hsnDigits: 4 as const };
      const counter = async (branch: { id: string; invoicePrefix: string }, code: string) => {
        const created = await call('POST', '/terminals', { branchId: branch.id, code, name: code }, auth);
        expect(created.status, JSON.stringify(created.json)).toBe(201);
        const device = { authorization: `Device ${(await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
        const store = new CounterStore(join(dir, `${code}.db`), { branch: branch.invoicePrefix, counter: code, roundToRupee: true, shop });
        stores.push(store);
        return {
          device, store, id: (created.json['terminal'] as Json)['id'] as string,
          send: async () => {
            const answers = (await call('POST', '/counter/messages', { messages: store.waiting() }, device)).json['answers'] as Array<{ key: string; status: 'applied' | 'refused'; reason?: string }>;
            store.settle(answers);
            return answers.map((a) => (a.reason ? `${a.status} ${a.reason}` : a.status));
          },
          ask: async (number: string) => call('GET', `/counter/bills?number=${encodeURIComponent(number)}`, undefined, device),
          hello: async () => (await call('POST', '/counter/hello', {}, device)).json['returnedElsewhere'] as CounterReturn[],
        };
      };
      const [k1, k2, e1] = [await counter(first, 'K1'), await counter(first, 'K2'), await counter(east, 'E1')];
      const rice = (((await call('POST', '/catalogue/products', { name: 'Rice', selling_price: 100, tax_class: 'NIL', cost_price: 60 }, auth)).json['variant'] as Json)['id'] as string);
      const selvi = randomUUID();
      await call('POST', '/customers', { id: selvi, name: 'Selvi', phone: '9876543210', limit: 5_000 }, auth);
      const lines = [{ variantId: rice, name: 'Rice', nameTa: null, unit: 'PCS', hsnCode: null, qtyMilli: 5_000, pricePaise: 10_000, mrpPaise: null, discountPaise: 0, ratePercent: 0, cessPercent: 0 }];
      const bill = k1.store.commit({ type: 'S', billDate: todayInIndia(), lines, payments: [{ mode: 'kadan', amountPaise: 30_000 }, { mode: 'cash', amountPaise: 20_000 }] }, new Date(), {}, { id: selvi, name: 'Selvi', nameTa: null, owedPaise: 30_000 });
      // Not there before it has arrived.
      expect((await k2.ask(bill.number)).json).toEqual({ bills: [] });
      expect(await k1.send()).toEqual(['applied']);
      await k1.hello();

      // By a part of its number too; whole, with its customer. A counter just heard of is not said to be silent.
      const found = (await e1.ask(bill.number.slice(-6).toLowerCase())).json['bills'] as unknown as CounterBill[];
      expect(found).toHaveLength(1);
      const kept = k1.store.bill(bill.id) as KeptBill;
      expect(found[0]).toMatchObject({ id: bill.id, number: bill.number, billDate: bill.billDate, grandPaise: 50_000, counter: 'K1', silentSince: null, returns: [], customer: { id: selvi, name: 'Selvi' } });
      expect(found[0].lines).toEqual(kept.lines);
      const back = async (at: typeof k1, qtyMilli: number, mode: 'cash' | 'kadan' = 'cash') => {
        const of = ((await at.ask(bill.number)).json['bills'] as unknown as CounterBill[])[0];
        at.store.heardOfReturns(of.returns);
        return at.store.takeBack({ billId: bill.id, lines: [{ lineNo: 1, qtyMilli }], mode, reason: 'Stones', restock: true, recipient: null }, todayInIndia(), new Date(), {}, { ...of, payments: [], printed: 0, customer: of.customer && { ...of.customer, owedPaise: 0 } } as KeptBill);
      };
      const onHand = async (branchId: string) => (await call('GET', `/inventory/batches?variantId=${rice}&branchId=${branchId}`, undefined, auth)).json['onHand'];
      // Two in the other branch, off her account: into the stock there.
      const one = await back(e1, 2_000, 'kadan');
      expect(await e1.send()).toEqual(['applied']);
      expect([await onHand(first.id), await onHand(east.id)]).toEqual([-5, 2]);
      expect((await call('GET', `/customers/${selvi}`, undefined, auth)).json['balance']).toBe(100);
      // The counter that sold them hears of it, and of nobody else's; it can then give back no more than is left, without a line too.
      const told = await k1.hello();
      expect(told).toEqual([{ noteId: one.id, billId: bill.id, lines: [{ lineNo: 1, qtyMilli: 2_000 }] }]);
      expect([await k2.hello(), await e1.hello()]).toEqual([[], []]);
      k1.store.heardOfReturns(told);
      expect(() => k1.store.takeBack({ billId: bill.id, lines: [{ lineNo: 1, qtyMilli: 3_001 }], mode: 'cash', reason: 'Stones', restock: true, recipient: null }, todayInIndia())).toThrow('QTY');
      // Asked at the same moment, both are told that three are left: the cloud takes one of them and says so of the other.
      const [here, there] = [await back(k2, 3_000), await back(e1, 3_000)];
      expect([here.grandPaise, there.grandPaise]).toEqual([30_000, 30_000]);
      expect((await Promise.all([k2.send(), e1.send()])).flat().sort()).toEqual(['applied', 'refused RETURNED']);
      expect(((await k2.ask(bill.number)).json['bills'] as unknown as CounterBill[])[0].returns.flatMap((r) => r.lines).reduce((n, l) => n + l.qtyMilli, 0)).toBe(5_000);

      // A PC that is gone: its bills are found, and that it was silent is said.
      await owner.query(`UPDATE core.terminal SET last_sync_at = now() - interval '2 hours' WHERE id = $1`, [k1.id]);
      expect(Date.now() - Date.parse(((await k2.ask(bill.number)).json['bills'] as unknown as CounterBill[])[0].silentSince as string)).toBeGreaterThan(7_000_000);
      for (const wrong of ['', '1', 'IK1', '%%%%', 'X'.repeat(17)]) expect((await k2.ask(wrong)).status, wrong).toBe(400);
      expect([(await call('GET', '/counter/bills?number=000001')).status, (await call('GET', '/counter/bills?number=000001', undefined, auth)).status]).toEqual([401, 403]);
      // Another shop's counter finds nothing of it, and cannot take it back.
      const stranger = { authorization: `Bearer ${(await signIn(`9${alt}5`)).token}` };
      await call('POST', '/organisations', { legalName: 'Other', tradeName: 'Other', gstScheme: 'unregistered', ownerName: 'X' }, stranger);
      const theirs = (((await call('GET', '/branches', undefined, stranger)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
      const x1 = await call('POST', '/terminals', { branchId: theirs.id, code: 'X1', name: 'X' }, stranger);
      const x = { authorization: `Device ${(await call('POST', '/terminals/register', { code: x1.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
      expect((await call('GET', `/counter/bills?number=${encodeURIComponent(bill.number)}`, undefined, x)).json).toEqual({ bills: [] });
      const xs = new CounterStore(join(dir, 'X1.db'), { branch: theirs.invoicePrefix, counter: 'X1', roundToRupee: true, shop });
      stores.push(xs);
      xs.takeBack({ billId: bill.id, lines: [{ lineNo: 1, qtyMilli: 1_000 }], mode: 'cash', reason: 'Mine', restock: true, recipient: null }, todayInIndia(), new Date(), {}, kept);
      expect(((await call('POST', '/counter/messages', { messages: xs.waiting() }, x)).json['answers'] as Json[]).map((a) => a['reason'])).toEqual(['BILL']);
    } finally {
      for (const s of stores) s.close();
      await owner.end();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('asks a shop under regular GST once a year how big its turnover was, and tells the counters what follows (ADR-044, WSO-068, ISS-080, ISS-083)', async () => {
    const alt = String((Number(suffix) + 101) % 100_000_000).padStart(8, '0');
    const auth = { authorization: `Bearer ${(await signIn(`9${alt}0`)).token}` };
    const orgId = ((await call('POST', '/organisations', { legalName: 'Big Stores', tradeName: 'Big Stores', gstScheme: 'regular', gstin: '33AAAAA0000A1Z0', ownerName: 'Devi' }, auth)).json['organisation'] as Json)['id'] as string;
    const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string };
    const created = await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, auth);
    const device = { authorization: `Device ${(await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
    for (const [name, tax_class, hsn_code] of [['Tea', 'GST5', '0902'], ['Oil', 'GST5', '151620'], ['Soap', 'GST18', undefined], ['Rice', 'NIL', '1006']]) expect((await call('POST', '/catalogue/products', { name, selling_price: 100, tax_class, ...(hsn_code ? { hsn_code } : {}) }, auth)).status).toBe(201);
    const view = async (headers: Record<string, string> = auth) => (await call('GET', '/organisations/turnover', undefined, headers)).json;
    const say = async (band: unknown, headers: Record<string, string> = auth) => call('PUT', '/organisations/turnover', { band }, headers);
    const told = async () => (await call('POST', '/counter/hello', {}, device)).json['turnover'];
    const begins = Number(todayInIndia().slice(0, 4)) - (todayInIndia().slice(5, 7) < '04' ? 1 : 0), name = (y: number) => `${y}-${String((y + 1) % 100).padStart(2, '0')}`;

    // Not said yet: the counters are told just that.
    expect([await view(), await told()]).toEqual([{ asked: true, band: null, answeredFor: null, lastYear: name(begins - 1), due: true, shortHsn: 1 }, null]);
    for (const wrong of [undefined, 'big', 5]) expect(((await say(wrong)).json['errors'] as Json[]).map((e) => e['field'])).toEqual(['band']);
    expect((await say('never')).json).toMatchObject({ band: 'never', answeredFor: name(begins - 1), due: false, shortHsn: 1 });
    expect(await told()).toEqual({ hsnDigits: 4, eInvoice: false });
    await say('before');
    expect(await told()).toEqual({ hsnDigits: 4, eInvoice: true });
    // Six digits now: tea has four, soap none, oil six; rice bears no tax.
    expect((await say('last')).json).toMatchObject({ band: 'last', due: false, shortHsn: 2 });
    expect(await told()).toEqual({ hsnDigits: 6, eInvoice: true });
    expect((await call('GET', '/reports/gst', undefined, auth)).json).toMatchObject({ hsnDigits: 6 });

    // In a new year it is asked again; until then the counters go by what was said.
    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    try {
      await owner.query(`UPDATE core.setting SET value = jsonb_set(value, '{year}', to_jsonb($2::int)) WHERE org_id = $1 AND key = 'gst.turnover'`, [orgId, begins - 1]);
    } finally {
      await owner.end();
    }
    expect([await view(), await told()]).toMatchObject([{ band: 'last', answeredFor: name(begins - 2), due: true }, { hsnDigits: 6, eInvoice: true }]);

    // The owner alone answers.
    expect((await call('POST', '/users', { name: 'M', phone: `9${alt}1`, role: 'manager' }, auth)).status).toBe(201);
    const manager = { authorization: `Bearer ${(await signIn(`9${alt}1`)).token}`, 'x-org-id': orgId };
    expect([(await say('never', manager)).status, (await call('GET', '/organisations/turnover')).status, (await call('GET', '/organisations/turnover', undefined, device)).status]).toEqual([403, 401, 401]);
    // A shop without registration is not asked, and its counter is told that nothing follows.
    const small = { authorization: `Bearer ${(await signIn(`9${alt}5`)).token}` };
    await call('POST', '/organisations', { legalName: 'Small', tradeName: 'Small', gstScheme: 'unregistered', ownerName: 'X' }, small);
    expect(await view(small)).toMatchObject({ asked: false, due: false, shortHsn: 0 });
    const theirs = (((await call('GET', '/branches', undefined, small)).json['branches'] as Json[])[0]) as { id: string };
    const x1 = await call('POST', '/terminals', { branchId: theirs.id, code: 'X1', name: 'X' }, small);
    const x = { authorization: `Device ${(await call('POST', '/terminals/register', { code: x1.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
    expect((await call('POST', '/counter/hello', {}, x)).json['turnover']).toEqual({ hsnDigits: 4, eInvoice: false });
  }, 60_000);

  it('gives an owner all data of the shop in one zip, once for each ticket, without secrets and without anything of another shop, and leaves no table out unsaid (ADR-045, WSO-069, AC-ADMIN-007)', async () => {
    const alt = String((Number(suffix) + 107) % 100_000_000).padStart(8, '0');
    const shopOf = async (phone: string, name: string) => {
      const auth = { authorization: `Bearer ${(await signIn(phone)).token}` };
      const orgId = ((await call('POST', '/organisations', { legalName: name, tradeName: name, gstScheme: 'unregistered', ownerName: 'Devi' }, auth)).json['organisation'] as Json)['id'] as string;
      const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
      const created = await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, auth);
      const device = { authorization: `Device ${(await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: 'ed25519:test' })).json['deviceToken']}` };
      const rice = (((await call('POST', '/catalogue/products', { name: `Rice of ${name}`, name_ta: 'அரிசி, "பழைய"', selling_price: 1_000, tax_class: 'NIL' }, auth)).json['variant'] as Json)['id'] as string);
      await call('POST', '/customers', { id: randomUUID(), name: `=HYPERLINK("${name}")`, phone: '9876543210' }, auth);
      return { auth, orgId, branch, device, rice };
    };
    const [one, two] = [await shopOf(`9${alt}0`, 'Export One'), await shopOf(`9${alt}5`, 'Export Two')];
    const id = ulid(), billDate = todayInIndia();
    const totals = billTotals([{ variantId: one.rice, name: 'Rice', nameTa: 'அரிசி', unit: 'PCS', hsnCode: null, qtyMilli: 1000, pricePaise: 100_050, mrpPaise: null, discountPaise: 0, ratePercent: 0, cessPercent: 0 }], false);
    const body = { id, number: billNumber('S', one.branch.invoicePrefix, 'K1', financialYear(billDate), 1), type: 'S', billDate, createdAt: new Date().toISOString(), recipient: null, payments: [{ mode: 'cash', amountPaise: 100_050 }], shop: { name: 'Export One', nameTa: null, address: 'x', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'unregistered', gstin: null, fssai: null, hsnDigits: 4 }, ...totals };
    expect((await call('POST', '/counter/messages', { messages: [{ key: `${id}:BillCreated:1`, type: 'BillCreated', body }] }, one.device)).json['answers']).toMatchObject([{ status: 'applied' }]);
    const share = await call('POST', `/sales/bills/${((await call('GET', '/sales/bills', undefined, one.auth)).json['bills'] as Json[])[0]['id']}/share`, {}, one.auth);
    const link = createHash('sha256').update(String(share.json['path']).slice(3)).digest('hex');

    const fetchZip = async (ticket: unknown) => app.inject({ method: 'POST', url: '/api/v1/exports/file', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: `ticket=${encodeURIComponent(String(ticket))}` });
    const asked = await call('POST', '/exports', {}, one.auth);
    expect(asked.status, JSON.stringify(asked.json)).toBe(201);
    const ticket = asked.json['ticket'];
    const answer = await fetchZip(ticket);
    expect([answer.statusCode, answer.headers['content-type'], answer.headers['content-disposition']]).toEqual([200, 'application/zip', expect.stringMatching(/^attachment; filename="Webshopify-One-\d{4}-\d\d-\d\d\.zip"$/)]);
    const files = unzipped(answer.rawPayload);
    const table = (name: string) => JSON.parse(files[`json/${name}.json`]) as Json[];

    // Each table of the database that belongs to a shop is in it, or is named with its reason.
    const owner = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await owner.connect();
    try {
      const { rows } = await owner.query<{ name: string }>(`SELECT n.nspname || '.' || c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'org_id' WHERE c.relkind IN ('r', 'p') AND n.nspname NOT LIKE 'pg\\_%' ORDER BY 1`);
      expect(rows.map((r) => r.name)).toEqual([...EXPORTED.map((t) => t.name), ...Object.keys(NOT_EXPORTED)].sort());
      const secrets = await owner.query<{ s: string }>(`SELECT token_hash AS s FROM core.device_session WHERE org_id = $1 UNION ALL SELECT code_hash FROM core.terminal_registration WHERE org_id = $1 UNION ALL SELECT token_hash FROM core.export_ticket WHERE org_id = $1`, [one.orgId]);
      expect(secrets.rows.length).toBeGreaterThan(2);
      const everything = Object.values(files).join('\n');
      for (const secret of [link, ticket as string, ...secrets.rows.map((r) => r.s)]) expect(everything.includes(secret)).toBe(false);
      expect(/token_hash|pin_hash|code_hash|password/.test(everything)).toBe(false);
      expect([everything.includes(two.orgId), everything.includes('Export Two'), everything.includes(two.rice)]).toEqual([false, false, false]);
    } finally {
      await owner.end();
    }

    // Exactly what is there, in both forms, with as many rows as the list says.
    const manifest = JSON.parse(files['manifest.json']) as { complete: boolean; tables: Array<{ table: string; rows: number }> };
    expect(manifest.complete).toBe(true);
    for (const { table: name, rows } of manifest.tables) expect([name, table(name).length]).toEqual([name, rows]);
    expect(table('sales.bill')).toMatchObject([{ number: body.number, grand_total: 1_000.5, org_id: one.orgId }]);
    expect(table('sales.bill_line')).toMatchObject([{ name_ta: 'அரிசி', qty: 1 }]);
    expect(table('crm.customer')).toMatchObject([{ name: '=HYPERLINK("Export One")', phone: '9876543210' }]);
    expect(files['csv/crm.customer.csv']).toContain(`"'=HYPERLINK(""Export One"")"`);
    expect(files['csv/catalogue.product.csv'].startsWith('\ufeffid,org_id,')).toBe(true);
    expect(files['csv/catalogue.product.csv']).toContain('"அரிசி, ""பழைய"""');
    expect(table('tax.tax_rate').length).toBeGreaterThan(5);
    expect(JSON.parse(files['json/people.json'])).toMatchObject([{ name: 'Devi', role: 'owner' }]);
    expect(files['README.txt']).toContain('உங்கள் கடையின்');

    // Once, and only for a while; and only an owner gets a ticket.
    expect([(await fetchZip(ticket)).statusCode, (await fetchZip('x')).statusCode, (await fetchZip(undefined)).statusCode]).toEqual([404, 404, 404]);
    expect((await call('GET', '/exports', undefined, one.auth)).json).toMatchObject({ last: [{ by: 'Devi', whole: true }] });
    const late = (await call('POST', '/exports', {}, one.auth)).json['ticket'];
    const again = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
    await again.connect();
    await again.query(`UPDATE core.export_ticket SET requested_at = now() - interval '1 hour', expires_at = now() - interval '1 second' WHERE org_id = $1 AND used_at IS NULL`, [one.orgId]);
    expect((await fetchZip(late)).statusCode).toBe(404);
    for (const [i, role] of ['manager', 'accountant'].entries()) {
      expect((await call('POST', '/users', { name: role, phone: `9${alt}${i + 1}`, role }, one.auth)).status).toBe(201);
      const theirs = { authorization: `Bearer ${(await signIn(`9${alt}${i + 1}`)).token}`, 'x-org-id': one.orgId };
      expect([(await call('POST', '/exports', {}, theirs)).status, (await call('GET', '/exports', undefined, theirs)).status], role).toEqual([403, 403]);
    }
    expect([(await call('POST', '/exports', {})).status, (await call('POST', '/exports', {}, one.device)).status]).toEqual([401, 403]);
    // The account has run out: the data is the shop's all the same.
    await again.query(`UPDATE core.subscription SET period_start = now() - interval '40 days', period_end = now() - interval '20 days', access_until = now() - interval '10 days' WHERE org_id = $1`, [one.orgId]);
    await again.query(`UPDATE core.entitlement SET effective_to = now() - interval '10 days' WHERE org_id = $1`, [one.orgId]);
    await again.end();
    expect((await call('POST', '/customers', { id: randomUUID(), name: 'X' }, one.auth)).json['code']).toBe('ACCOUNT_READ_ONLY');
    const last = await call('POST', '/exports', {}, one.auth);
    expect([last.status, (await fetchZip(last.json['ticket'])).statusCode]).toEqual([201, 200]);
  }, 60_000);

  it('replaces the PC of a counter by a counter of its own, and takes the bills the old one could not send from its second copy, for whoever may bring them (ADR-028, ISS-078, ISS-081)', async () => {
    const alt = String((Number(suffix) + 11) % 100_000_000).padStart(8, '0');
    const shopOf = async (phone: string) => {
      const auth = { authorization: `Bearer ${(await signIn(phone)).token}` };
      const orgId = ((await call('POST', '/organisations', { legalName: 'PC Stores', tradeName: 'PC Stores', gstScheme: 'unregistered', ownerName: 'PC' }, auth)).json['organisation'] as Json)['id'] as string;
      const branch = (((await call('GET', '/branches', undefined, auth)).json['branches'] as Json[])[0]) as { id: string; invoicePrefix: string };
      const item = (((await call('POST', '/catalogue/products', { name: 'Soap', selling_price: 10, tax_class: 'NIL' }, auth)).json['variant'] as Json)['id'] as string);
      return { auth, orgId, branch, item };
    };
    interface Made { id: string; code: string; replacesId: string | null; status: string }
    const joinWith = async (created: { status: number; json: Json }) => {
      expect(created.status, JSON.stringify(created.json)).toBe(201);
      const pair = generateKeyPairSync('ed25519');
      const registered = await call('POST', '/terminals/register', { code: created.json['registrationCode'], devicePublicKey: `ed25519:${spkiOf(pair.publicKey)}` });
      const device = { authorization: `Device ${registered.json['deviceToken']}` };
      return { ...(created.json['terminal'] as unknown as Made), registered: registered.status, device, pair };
    };
    const shop = await shopOf(`9${alt}0`);
    const { auth, branch } = shop;
    const k1 = await joinWith(await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, auth));
    const cloudKey = (await call('POST', '/counter/hello', {}, k1.device)).json['rescueKey'] as string;
    const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const billOf = (n: number, code = 'K1', item = shop.item, prefix = branch.invoicePrefix) => {
      const id = `01${Array.from({ length: 24 }, () => LETTERS[Math.floor(Math.random() * 32)]).join('')}`;
      const billDate = todayInIndia();
      const totals = billTotals([{ variantId: item, name: 'Soap', nameTa: null, unit: 'PCS', hsnCode: null, qtyMilli: 1000, pricePaise: 1_000, mrpPaise: null, discountPaise: 0, ratePercent: 0, cessPercent: 0 }], true);
      const body = { id, number: billNumber('S', prefix, code, financialYear(billDate), n), type: 'S', billDate, createdAt: new Date().toISOString(), recipient: null, payments: [{ mode: 'cash', amountPaise: 1_000 }], shop: { name: 'PC Stores', nameTa: null, address: 'x', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'unregistered', gstin: null, fssai: null, hsnDigits: 4 }, ...totals };
      return { key: `${id}:BillCreated:1`, type: 'BillCreated', body };
    };
    const send = async (messages: unknown[], device: Record<string, string>) => call('POST', '/counter/messages', { messages }, device);
    const sold = async () => (((await call('GET', `/inventory/movements?variantId=${shop.item}&branchId=${branch.id}`, undefined, auth)).json as unknown as Json[]).length);
    expect((await send([billOf(1)], k1.device)).status).toBe(200);

    // ---- a new PC: the next code, and the old counter works until the new one has joined ----
    const list = async () => ((await call('GET', '/terminals', undefined, auth)).json as unknown as Made[]).map((t) => `${t.code} ${t.status}`).sort();
    const tried = await call('POST', `/terminals/${k1.id}/replace`, undefined, auth);
    expect(tried.json['terminal']).toMatchObject({ code: 'K2', name: 'Front', status: 'pending', replacesId: k1.id });
    // The code was not used in time: again, and the first is worth nothing any more.
    const again = await call('POST', `/terminals/${k1.id}/replace`, undefined, auth);
    expect(await list()).toEqual(['K1 active', 'K2 deactivated', 'K3 pending']);
    expect((await call('POST', '/terminals/register', { code: tried.json['registrationCode'], devicePublicKey: 'pk' })).status).toBe(403);
    expect((await call('POST', '/counter/hello', {}, k1.device)).status).toBe(200);
    // It takes no second place in the plan, and makes no room for one either.
    expect((await call('POST', '/terminals', { branchId: branch.id, code: 'X1', name: 'More' }, auth)).json['code']).toBe('PLAN_LIMIT');
    const k3 = await joinWith(again);
    expect([k3.registered, await list()]).toEqual([200, ['K1 deactivated', 'K2 deactivated', 'K3 active']]);
    // The old one is told in so many words; a stranger is not.
    for (const answer of [await call('POST', '/counter/hello', {}, k1.device), await send([billOf(2)], k1.device)]) expect([answer.status, answer.json['code']]).toEqual([401, 'COUNTER_REMOVED']);
    expect((await call('POST', '/counter/hello', {}, { authorization: 'Device nobody' })).json['code']).toBeUndefined();
    expect((await call('POST', `/terminals/${k1.id}/replace`, undefined, auth)).json['code']).toBe('COUNTER_REMOVED');

    // ---- the bills the old one had not sent ----
    const line = (m: { key: string; type: string; body: unknown }, by = k1, key = cloudKey) => seal(m, by.id, key, by.pair.privateKey);
    const bring = async (lines: unknown, headers: Record<string, string> = auth) => {
      const answer = await call('POST', '/sales/bills/bring-in', { lines }, headers);
      return answer.status === 200 ? answer.json : answer.status;
    };
    const nothing = { taken: 0, known: 0, refused: 0, unreadable: 0, notOurs: 0 };
    const [two, three] = [billOf(2), billOf(3)];
    expect(await bring([line(two), line(three)])).toEqual({ ...nothing, taken: 2 });
    expect(await bring([line(two), line(three), line(billOf(4))])).toEqual({ ...nothing, taken: 1, known: 2 });
    expect(await sold()).toBe(4);

    // Believed only as the counter wrote it.
    const forger = { ...k1, pair: generateKeyPairSync('ed25519') };
    const touched = JSON.parse(line(billOf(5))) as { t: string };
    const stranger = await shopOf(`9${alt}1`);
    const theirs = await joinWith(await call('POST', '/terminals', { branchId: stranger.branch.id, code: 'K1', name: 'Front' }, stranger.auth));
    expect(
      await bring([
        line(billOf(5), forger), // another's signature
        JSON.stringify({ ...touched, t: k3.id }), // said to be another counter's
        'torn at the en', // the end of a file
        line(billOf(5), k1, spkiOf(generateKeyPairSync('x25519').publicKey)), // for another cloud
        line(billOf(1, 'K1', stranger.item, stranger.branch.invoicePrefix), theirs), // another shop's
        line(billOf(1, 'K3'), k1), // a number of no series of its own
        line({ key: "a'b", type: 'x', body: null }),
      ]),
    ).toEqual({ taken: 0, known: 0, refused: 1, unreadable: 4, notOurs: 2 });
    expect(await sold()).toBe(4);
    expect(readLine(line(two))?.t).toBe(k1.id);
    expect(publicKeyFrom(cloudKey).asymmetricKeyType).toBe('x25519');

    // Who may: the owner and a manager of that branch; not a cashier, an accountant, a counter, or another shop.
    const person = async (role: string, n: number, branchScope?: string[]) => {
      expect((await call('POST', '/users', { name: role, phone: `9${alt}${n}`, role, ...(branchScope ? { branchScope } : {}) }, auth)).status).toBe(201);
      return { authorization: `Bearer ${(await signIn(`9${alt}${n}`)).token}`, 'x-org-id': shop.orgId };
    };
    const second = (await call('POST', '/branches', { name: 'Anna Nagar' }, auth)).json['id'] as string;
    const five = line(billOf(5));
    for (const headers of [await person('cashier', 2), await person('accountant', 3), k3.device, await person('manager', 4, [second])]) expect(await bring([five], headers)).toBe(403);
    expect(await bring([five], stranger.auth)).toEqual({ ...nothing, notOurs: 1 });
    // Also when the account is read-only: these bills were made.
    const manager = await person('manager', 5, [branch.id]);
    await shiftActiveSubscription(shop.orgId, -48, -24);
    expect(await bring([five], manager)).toEqual({ ...nothing, taken: 1 });
    for (const wrong of [undefined, 'x', [1], Array(101).fill('x')]) expect(await bring(wrong)).toBe(400);
    await shiftActiveSubscription(shop.orgId, 48, 72);

    // ---- a place freed twice over is given once ----
    const waits = await call('POST', `/terminals/${k3.id}/replace`, undefined, auth);
    await call('POST', `/terminals/${k3.id}/deactivate`, { reason: 'gone' }, auth);
    await joinWith(await call('POST', '/terminals', { branchId: branch.id, code: 'Z1', name: 'Other' }, auth));
    const late = await joinWith(waits);
    expect([late.registered, await list()]).toEqual([409, ['K1 deactivated', 'K2 deactivated', 'K3 deactivated', 'K4 pending', 'Z1 active']]);
  }, 60_000);
});
