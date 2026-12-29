import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { paymentProviderFrom } from './payment-provider';

describe('paymentProviderFrom', () => {
  it('offers no payments unless a provider is named', async () => {
    for (const name of [undefined, '', '  ', 'none']) {
      const provider = paymentProviderFrom(name, false);
      expect(provider.name).toBe('none');
      expect(provider.available).toBe(false);
      await expect(provider.createCheckout({ intentId: 'i', orgId: 'o', planCode: 'P', period: 'monthly', amount: 1, currency: 'INR' })).rejects.toBeInstanceOf(ServiceUnavailableException);
    }
  });

  it('allows the test provider outside production only', async () => {
    const provider = paymentProviderFrom('test', false);
    expect(provider.available).toBe(true);
    await expect(provider.createCheckout({ intentId: 'abc', orgId: 'o', planCode: 'P', period: 'annual', amount: 10, currency: 'INR' })).resolves.toEqual({ providerRef: 'test_abc', test: true });
    expect(() => paymentProviderFrom('test', true)).toThrow(/not allowed in production/);
  });

  it('refuses a provider that has no adapter yet', () => {
    expect(() => paymentProviderFrom('razorpay', false)).toThrow(/OD-009/);
  });
});
