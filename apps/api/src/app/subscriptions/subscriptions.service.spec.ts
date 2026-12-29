import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { NoPaymentProvider } from './payment-provider';
import { SubscriptionsService } from './subscriptions.service';

function serviceWith(signupMode: string | undefined): SubscriptionsService {
  const config = { get: (key: string) => (key === 'SIGNUP_MODE' ? signupMode : undefined) };
  const permissions = { require: async () => undefined }; // the caller is an owner
  return new SubscriptionsService({} as never, new NoPaymentProvider(), permissions as never, {} as never, config as never);
}

describe('SubscriptionsService sign-up switch', () => {
  it('lets new organisations in unless sign-up is closed', () => {
    expect(() => serviceWith(undefined).assertSignupOpen()).not.toThrow();
    expect(() => serviceWith('open').assertSignupOpen()).not.toThrow();
  });

  it('refuses new organisations with a clear code when SIGNUP_MODE=closed', () => {
    try {
      serviceWith('closed').assertSignupOpen();
      expect.unreachable('sign-up should be closed');
    } catch (error) {
      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({ code: 'SIGNUP_CLOSED' });
    }
  });
});

describe('SubscriptionsService checkout without a payment provider', () => {
  const ctx = { orgId: '00000000-0000-7000-8000-000000000001', userId: '00000000-0000-7000-8000-000000000002' };

  it('refuses to start a payment and says payments are not configured, before touching the database', async () => {
    // The database handle is an empty object: reaching it would throw a different error.
    try {
      await serviceWith('open').checkout(ctx as never, { planCode: 'RETAIL', period: 'monthly' });
      expect.unreachable('checkout should be refused');
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as ServiceUnavailableException).getResponse()).toMatchObject({ code: 'PAYMENTS_NOT_CONFIGURED' });
    }
  });

  it('checks the request before anything else', async () => {
    await expect(serviceWith('open').checkout(ctx as never, { period: 'monthly' })).rejects.toMatchObject({ status: 400 });
    await expect(serviceWith('open').checkout(ctx as never, { planCode: 'RETAIL', period: 'weekly' })).rejects.toMatchObject({ status: 400 });
  });
});
