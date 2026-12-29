/**
 * Manual stock entries (AC-INV-005): what a person may record by hand and how
 * each reason turns a typed quantity into a ledger delta. Pure, shared by the
 * API and later the POS.
 */
export type ManualReason = 'opening' | 'adjustment' | 'wastage' | 'count';

export const MANUAL_REASONS: readonly ManualReason[] = ['opening', 'adjustment', 'wastage', 'count'] as const;

export interface AdjustmentPlanInput {
  reason: ManualReason;
  /** Typed quantity: additive for opening, signed for adjustment, positive loss for wastage, the counted total for count. */
  quantity: number;
  onHand: number;
  /** Decimals the item's unit allows (0 for pieces, 3 for kilograms). */
  decimals: number;
}

export type AdjustmentPlan = { delta: number } | { error: 'reason' | 'quantity' | 'decimals' | 'zero'; message: string };

export function planAdjustment(input: AdjustmentPlanInput): AdjustmentPlan {
  const { reason, quantity, onHand, decimals } = input;
  if (!MANUAL_REASONS.includes(reason)) return { error: 'reason', message: `Reason must be one of ${MANUAL_REASONS.join(', ')}` };
  if (!Number.isFinite(quantity)) return { error: 'quantity', message: 'Quantity must be a number' };
  if (!hasAtMostDecimals(quantity, decimals)) {
    return { error: 'decimals', message: decimals === 0 ? 'Whole numbers only for this unit' : `Up to ${decimals} decimals for this unit` };
  }
  let delta: number;
  switch (reason) {
    case 'opening':
      if (quantity <= 0) return { error: 'quantity', message: 'Opening stock must be more than zero' };
      delta = quantity;
      break;
    case 'wastage':
      if (quantity <= 0) return { error: 'quantity', message: 'Wastage must be more than zero' };
      delta = -quantity;
      break;
    case 'count':
      if (quantity < 0) return { error: 'quantity', message: 'A count cannot be negative' };
      delta = quantity - onHand;
      break;
    default:
      delta = quantity;
  }
  delta = roundQty(delta);
  if (delta === 0) return { error: 'zero', message: 'No change' };
  return { delta };
}

/** True when `n` has no more than `decimals` decimal places (tolerant of binary noise). */
export function hasAtMostDecimals(n: number, decimals: number): boolean {
  const scaled = n * 10 ** decimals;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/** Quantities are stored with three decimals. */
export function roundQty(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

/** "12", "23.5", "−1.5", and with `signed` "+25" for ledger lines. */
export function formatQty(n: number, decimals: number, signed = false): string {
  const fixed = Math.abs(n).toFixed(decimals);
  const trimmed = decimals > 0 ? fixed.replace(/\.?0+$/, '') : fixed;
  const sign = n < 0 ? '−' : signed && n > 0 ? '+' : '';
  return `${sign}${trimmed}`;
}
