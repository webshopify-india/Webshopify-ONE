import { TURNOVER_BANDS, hsnDigitsOf, makesEInvoices, yearName, yearOf } from './turnover';

describe('what follows from the turnover', () => {
  it('asks for six digits by the last year, and for e-invoices by any year', () => {
    expect(TURNOVER_BANDS.map((b) => [b, hsnDigitsOf(b), makesEInvoices(b)])).toEqual([['never', 4, false], ['before', 4, true], ['last', 6, true]]);
    expect([hsnDigitsOf(null), makesEInvoices(null)]).toEqual([4, false]);
  });

  it('knows a financial year by its first day', () => {
    expect(['2027-03-31', '2027-04-01', '2027-01-01'].map(yearOf)).toEqual([2026, 2027, 2026]);
    expect([yearName(2026), yearName(2099)]).toEqual(['2026-27', '2099-00']);
  });
});
