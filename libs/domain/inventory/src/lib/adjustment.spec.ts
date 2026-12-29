import { describe, expect, it } from 'vitest';
import { formatQty, hasAtMostDecimals, planAdjustment } from './adjustment';

describe('planAdjustment', () => {
  it('turns each reason into a ledger delta', () => {
    expect(planAdjustment({ reason: 'opening', quantity: 25, onHand: 0, decimals: 3 })).toEqual({ delta: 25 });
    expect(planAdjustment({ reason: 'wastage', quantity: 1.5, onHand: 25, decimals: 3 })).toEqual({ delta: -1.5 });
    expect(planAdjustment({ reason: 'count', quantity: 23, onHand: 23.5, decimals: 3 })).toEqual({ delta: -0.5 });
    expect(planAdjustment({ reason: 'count', quantity: 30, onHand: 23.5, decimals: 3 })).toEqual({ delta: 6.5 });
    expect(planAdjustment({ reason: 'adjustment', quantity: -2, onHand: 10, decimals: 0 })).toEqual({ delta: -2 });
  });

  it('refuses nonsense quantities and no-op entries', () => {
    expect(planAdjustment({ reason: 'opening', quantity: 0, onHand: 0, decimals: 3 })).toMatchObject({ error: 'quantity' });
    expect(planAdjustment({ reason: 'opening', quantity: -5, onHand: 0, decimals: 3 })).toMatchObject({ error: 'quantity' });
    expect(planAdjustment({ reason: 'wastage', quantity: -1, onHand: 5, decimals: 3 })).toMatchObject({ error: 'quantity' });
    expect(planAdjustment({ reason: 'count', quantity: -1, onHand: 5, decimals: 3 })).toMatchObject({ error: 'quantity' });
    expect(planAdjustment({ reason: 'count', quantity: 5, onHand: 5, decimals: 3 })).toMatchObject({ error: 'zero' });
    expect(planAdjustment({ reason: 'adjustment', quantity: 0, onHand: 5, decimals: 3 })).toMatchObject({ error: 'zero' });
    expect(planAdjustment({ reason: 'adjustment', quantity: Number.NaN, onHand: 5, decimals: 3 })).toMatchObject({ error: 'quantity' });
    expect(planAdjustment({ reason: 'sale' as never, quantity: 1, onHand: 5, decimals: 3 })).toMatchObject({ error: 'reason' });
  });

  it('enforces the unit decimals', () => {
    expect(planAdjustment({ reason: 'opening', quantity: 1.5, onHand: 0, decimals: 0 })).toMatchObject({ error: 'decimals', message: 'Whole numbers only for this unit' });
    expect(planAdjustment({ reason: 'opening', quantity: 1.2345, onHand: 0, decimals: 3 })).toMatchObject({ error: 'decimals' });
    expect(hasAtMostDecimals(0.1 + 0.2, 1)).toBe(true); // binary noise tolerated
    expect(hasAtMostDecimals(2.01, 2)).toBe(true);
    expect(hasAtMostDecimals(2.005, 2)).toBe(false); // three decimals typed for a two-decimal unit
  });
});

describe('formatQty', () => {
  it('trims zeros, keeps whole units whole, and signs ledger lines', () => {
    expect(formatQty(12, 3)).toBe('12');
    expect(formatQty(23.5, 3)).toBe('23.5');
    expect(formatQty(100, 3)).toBe('100');
    expect(formatQty(10, 0)).toBe('10');
    expect(formatQty(-1.5, 3)).toBe('−1.5');
    expect(formatQty(25, 3, true)).toBe('+25');
    expect(formatQty(0, 3)).toBe('0');
  });
});
