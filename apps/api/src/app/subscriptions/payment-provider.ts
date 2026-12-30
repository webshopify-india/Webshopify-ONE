import { ServiceUnavailableException } from '@nestjs/common';
import type { BillingPeriod } from '@webshopify-one/contracts';

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export interface CheckoutRequest {
  intentId: string;
  orgId: string;
  planCode: string;
  period: BillingPeriod;
  amount: number;
  currency: string;
}

export interface CheckoutStart {
  /** The provider's own reference for this payment. */
  providerRef: string;
  /** Where the owner pays: the provider's hosted page. Card and UPI details never reach this API. */
  redirectUrl?: string;
  /** True only for the development provider, which the application confirms with a button. */
  test?: boolean;
}

/**
 * The payment partner for the platform's own plans (ADR-012). The real adapter
 * arrives when OD-009 names the partner: a hosted payment page plus a signed
 * webhook. Until then `none` is the default and no plan can be bought.
 */
export interface PaymentProvider {
  readonly name: string;
  readonly available: boolean;
  createCheckout(request: CheckoutRequest): Promise<CheckoutStart>;
}

export class NoPaymentProvider implements PaymentProvider {
  readonly name = 'none';
  readonly available = false;
  async createCheckout(): Promise<CheckoutStart> {
    throw new ServiceUnavailableException({ message: 'Online payment is not configured', code: 'PAYMENTS_NOT_CONFIGURED' });
  }
}

/** Development and CI only: nothing is charged; the confirmation is a signed-in owner's request. */
export class TestPaymentProvider implements PaymentProvider {
  readonly name = 'test';
  readonly available = true;
  async createCheckout(request: CheckoutRequest): Promise<CheckoutStart> {
    return { providerRef: `test_${request.intentId}`, test: true };
  }
}

export function paymentProviderFrom(name: string | undefined, production: boolean): PaymentProvider {
  const provider = (name ?? '').trim() || 'none';
  if (provider === 'none') return new NoPaymentProvider();
  if (provider === 'test') {
    if (production) throw new Error('PAYMENT_PROVIDER=test is not allowed in production');
    return new TestPaymentProvider();
  }
  throw new Error(`PAYMENT_PROVIDER "${provider}" is not implemented: the gateway adapter waits for OD-009`);
}
