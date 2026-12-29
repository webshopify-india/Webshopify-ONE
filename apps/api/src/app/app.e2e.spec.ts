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
import { eq } from 'drizzle-orm';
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
  const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown, headers: Record<string, string> = {}) => {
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
    delete process.env['TENANT_SOURCE'];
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
