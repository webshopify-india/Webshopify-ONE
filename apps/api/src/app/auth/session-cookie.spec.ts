import { describe, expect, it } from 'vitest';
import { sessionCookieName } from './auth.guard';

describe('sessionCookieName', () => {
  it('uses the __Host- prefix in production so no sibling site can plant the cookie', () => {
    expect(sessionCookieName(true)).toBe('__Host-wso_session');
  });

  it('keeps a plain name where there is no HTTPS (development and tests)', () => {
    expect(sessionCookieName(false)).toBe('wso_session');
  });
});
