import { describe, expect, it } from 'vitest';
import { accountAccess, addMonths, demoPeriod, paidPeriod } from './account';

const at = (iso: string) => new Date(iso);

describe('accountAccess', () => {
  const demo = { kind: 'demo' as const, periodEnd: '2027-01-06T10:00:00Z', accessUntil: '2027-01-06T10:00:00Z' };

  it('gives a demo full access with the days left rounded up', () => {
    expect(accountAccess(demo, at('2027-01-01T10:00:00Z'))).toEqual({ state: 'full', reason: 'ACTIVE', canWrite: true, daysLeft: 5 });
    expect(accountAccess(demo, at('2027-01-01T10:00:01Z')).daysLeft).toBe(5);
    expect(accountAccess(demo, at('2027-01-05T09:59:59Z')).daysLeft).toBe(2);
    expect(accountAccess(demo, at('2027-01-05T22:00:00Z')).daysLeft).toBe(1);
    expect(accountAccess(demo, at('2027-01-06T10:00:00Z'))).toMatchObject({ state: 'full', daysLeft: 1 }); // the last instant
  });

  it('makes a demo read-only the moment it ends, with no grace', () => {
    expect(accountAccess(demo, at('2027-01-06T10:00:00.001Z'))).toEqual({ state: 'read_only', reason: 'DEMO_ENDED', canWrite: false, daysLeft: 0 });
    expect(accountAccess(demo, at('2028-01-01T00:00:00Z')).reason).toBe('DEMO_ENDED');
  });

  it('walks a paid plan through active, grace and lapsed', () => {
    const paid = { kind: 'paid' as const, periodEnd: '2027-02-01T00:00:00Z', accessUntil: '2027-02-04T00:00:00Z' };
    expect(accountAccess(paid, at('2027-01-15T00:00:00Z'))).toMatchObject({ state: 'full', reason: 'ACTIVE', canWrite: true, daysLeft: 17 });
    expect(accountAccess(paid, at('2027-02-01T00:00:01Z'))).toEqual({ state: 'grace', reason: 'GRACE', canWrite: true, daysLeft: 3 });
    expect(accountAccess(paid, at('2027-02-03T12:00:00Z')).daysLeft).toBe(1);
    expect(accountAccess(paid, at('2027-02-04T00:00:01Z'))).toEqual({ state: 'read_only', reason: 'SUBSCRIPTION_LAPSED', canWrite: false, daysLeft: 0 });
  });

  it('treats a missing subscription as read-only and tolerates dates as Date objects', () => {
    expect(accountAccess(null)).toEqual({ state: 'read_only', reason: 'NO_SUBSCRIPTION', canWrite: false, daysLeft: 0 });
    expect(accountAccess(undefined).canWrite).toBe(false);
    const dates = { kind: 'demo' as const, periodEnd: at('2027-01-06T10:00:00Z'), accessUntil: at('2027-01-06T10:00:00Z') };
    expect(accountAccess(dates, at('2027-01-04T10:00:00Z')).daysLeft).toBe(2);
  });

  it('never lets access end before the period does, whatever the row says', () => {
    const odd = { kind: 'paid' as const, periodEnd: '2027-02-01T00:00:00Z', accessUntil: '2027-01-01T00:00:00Z' };
    expect(accountAccess(odd, at('2027-01-20T00:00:00Z')).state).toBe('full');
    expect(accountAccess(odd, at('2027-02-01T00:00:01Z')).state).toBe('read_only');
  });
});

describe('periods', () => {
  it('ends a five-day demo exactly five days later, with no grace', () => {
    const { periodEnd, accessUntil } = demoPeriod(at('2027-01-01T10:30:00Z'), 5);
    expect(periodEnd.toISOString()).toBe('2027-01-06T10:30:00.000Z');
    expect(accessUntil).toEqual(periodEnd);
    expect(() => demoPeriod(at('2027-01-01T00:00:00Z'), 0)).toThrow();
    expect(() => demoPeriod(at('2027-01-01T00:00:00Z'), 2.5)).toThrow();
  });

  it('runs a paid period for one calendar month or year, then the grace days', () => {
    const monthly = paidPeriod(at('2027-01-15T08:00:00Z'), 'monthly', 3);
    expect(monthly.periodEnd.toISOString()).toBe('2027-02-15T08:00:00.000Z');
    expect(monthly.accessUntil.toISOString()).toBe('2027-02-18T08:00:00.000Z');
    const annual = paidPeriod(at('2027-01-15T08:00:00Z'), 'annual', 0);
    expect(annual.periodEnd.toISOString()).toBe('2028-01-15T08:00:00.000Z');
    expect(annual.accessUntil).toEqual(annual.periodEnd);
    expect(() => paidPeriod(at('2027-01-15T08:00:00Z'), 'monthly', -1)).toThrow();
  });

  it('clamps to the last day of a shorter month', () => {
    expect(addMonths(at('2027-01-31T00:00:00Z'), 1).toISOString()).toBe('2027-02-28T00:00:00.000Z');
    expect(addMonths(at('2028-01-31T00:00:00Z'), 1).toISOString()).toBe('2028-02-29T00:00:00.000Z'); // leap year
    expect(addMonths(at('2027-08-31T00:00:00Z'), 1).toISOString()).toBe('2027-09-30T00:00:00.000Z');
    expect(addMonths(at('2028-02-29T00:00:00Z'), 12).toISOString()).toBe('2029-02-28T00:00:00.000Z');
    expect(addMonths(at('2027-12-10T00:00:00Z'), 1).toISOString()).toBe('2028-01-10T00:00:00.000Z');
  });
});
