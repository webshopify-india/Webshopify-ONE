import { describe, expect, it } from 'vitest';
import { LOG_REDACT_PATHS, requestIdFrom } from './request-id';

describe('requestIdFrom', () => {
  it('keeps a well-formed caller id and takes the first of several', () => {
    expect(requestIdFrom('pos-7f3a9c2e-0001')).toBe('pos-7f3a9c2e-0001');
    expect(requestIdFrom(['edge:ab12cd34', 'other'])).toBe('edge:ab12cd34');
  });

  it('replaces missing, short or unsafe ids with a UUID', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    expect(requestIdFrom(undefined)).toMatch(uuid);
    expect(requestIdFrom('short')).toMatch(uuid);
    expect(requestIdFrom('has spaces in it')).toMatch(uuid);
    expect(requestIdFrom('x'.repeat(129))).toMatch(uuid);
    expect(requestIdFrom('<script>alert(1)</script>')).toMatch(uuid);
  });

  it('redacts the credential-bearing headers', () => {
    expect(LOG_REDACT_PATHS).toEqual(expect.arrayContaining(['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]']));
  });
});
