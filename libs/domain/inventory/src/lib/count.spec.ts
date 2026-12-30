import { describe, expect, it } from 'vitest';
import { CORRECTION_REASONS, belowZeroAfterPosting, countDifference, countIsOutdated, differenceByItem, outdatesCount, summariseCount } from './count';

describe('a stock count (AC-INV-007)', () => {
  it('posts what was found less what the records said at that moment, to three decimals', () => {
    expect(countDifference(8, 10)).toBe(-2);
    expect(countDifference(10, 10)).toBe(0);
    expect(countDifference(12.5, 10)).toBe(2.5);
    expect(countDifference(0, 3)).toBe(-3);
    expect(countDifference(0.3, 0.1)).toBe(0.2); // no binary noise
    expect(countDifference(5, -2)).toBe(7); // the records were below zero
  });

  it('stays right while the shop goes on selling: the difference, not the counted figure, is what is posted', () => {
    // Counted 8 where the records said 10; three more were sold before the count was posted.
    const onHandWhenPosted = 10 - 3;
    expect(onHandWhenPosted + countDifference(8, 10)).toBe(5); // 8 on the shelf less the 3 sold
  });

  it('goes out of date when the same figure is put right by hand, not when goods really come or go', () => {
    for (const reason of ['opening', 'adjustment', 'wastage', 'count']) expect(outdatesCount({ reason, qtyDelta: 1 })).toBe(true);
    for (const reason of ['sale', 'return', 'purchase_return', 'transfer_in', 'transfer_out']) expect(outdatesCount({ reason, qtyDelta: -1 })).toBe(false);
    expect(outdatesCount({ reason: 'purchase', qtyDelta: 10 })).toBe(false); // goods arrived
    expect(outdatesCount({ reason: 'purchase', qtyDelta: -10 })).toBe(true); // a bill entered by mistake was cancelled
    // What was short of a transfer on arrival is written off by the receipt itself: goods that never reached the shelf.
    expect(outdatesCount({ reason: 'wastage', qtyDelta: -1, refType: 'transfer_line' })).toBe(false);
    expect(outdatesCount({ reason: 'wastage', qtyDelta: -1, refType: null })).toBe(true);
    expect(outdatesCount({ reason: 'transfer_out', qtyDelta: 10, refType: 'transfer_line' })).toBe(false); // a transfer taken back
    // The list the database query is built from says the same.
    for (const reason of CORRECTION_REASONS) expect(outdatesCount({ reason, qtyDelta: -1 })).toBe(true);
    // A line remembers how many corrections its part had seen; one more since then, and it is counted again.
    expect(countIsOutdated(2, 2)).toBe(false);
    expect(countIsOutdated(2, 3)).toBe(true);
    expect(countIsOutdated(0, 0)).toBe(false);
  });

  it('adds up the differences of an item counted in several parts', () => {
    const lines = [
      { variantId: 'milk', countedQty: 4, bookQty: 6 }, // one batch, two short
      { variantId: 'milk', countedQty: 11, bookQty: 10 }, // another batch, one over
      { variantId: 'milk', countedQty: 0, bookQty: 0.5 }, // stock without a batch
      { variantId: 'dal', countedQty: 20, bookQty: 19.5 },
    ];
    expect([...differenceByItem(lines)]).toEqual([
      ['milk', -1.5],
      ['dal', 0.5],
    ]);
  });

  it('names the items posting would take below zero, given what is on hand now', () => {
    const lines = [
      { variantId: 'rice', countedQty: 2, bookQty: 10 }, // eight short when counted
      { variantId: 'oil', countedQty: 5, bookQty: 6 },
    ];
    // Five rice were sold after the count: the records say 5, the count says 8 fewer.
    expect(belowZeroAfterPosting(lines, new Map([['rice', 5], ['oil', 6]]))).toEqual([{ variantId: 'rice', onHand: 5, after: -3 }]);
    expect(belowZeroAfterPosting(lines, new Map([['rice', 10], ['oil', 6]]))).toEqual([]);
    expect(belowZeroAfterPosting(lines, new Map())).toEqual([
      { variantId: 'rice', onHand: 0, after: -8 },
      { variantId: 'oil', onHand: 0, after: -1 },
    ]);
  });

  it('sums a count up for its reviewer: how many parts differ, and what that is worth at cost', () => {
    expect(
      summariseCount([
        { countedQty: 10, bookQty: 10, costPrice: 50 }, // as the records say
        { countedQty: 8, bookQty: 10, costPrice: 52.5 }, // two missing: 105.00
        { countedQty: 12, bookQty: 10, costPrice: 20 }, // two extra: 40.00
        { countedQty: 0.75, bookQty: 1, costPrice: 33.3333 }, // a quarter missing: 8.33
        { countedQty: 3, bookQty: 0, costPrice: null }, // extra, but nobody knows what it cost
      ]),
    ).toEqual({ counted: 5, differences: 4, more: 2, less: 2, valueMore: 40, valueLess: 113.33, unvalued: 1 });
    expect(summariseCount([])).toEqual({ counted: 0, differences: 0, more: 0, less: 0, valueMore: 0, valueLess: 0, unvalued: 0 });
  });
});
