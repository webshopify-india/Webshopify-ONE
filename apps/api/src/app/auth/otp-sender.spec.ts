import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleOtpSender, OperatorOtpSender, maskPhone, otpSenderFor } from './otp-sender';

describe('sign-in code senders', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('masks the number in the log', () => {
    expect(maskPhone('9876543210')).toBe('98xxxxxx10');
  });

  it('development sender returns the code to the page outside production only', async () => {
    const sender = new ConsoleOtpSender();
    vi.stubEnv('NODE_ENV', 'development');
    expect(await sender.send('9876543210', '123456')).toEqual({ channel: 'console', devCode: '123456' });
    vi.stubEnv('NODE_ENV', 'production');
    expect(await sender.send('9876543210', '123456')).toEqual({ channel: 'console', devCode: undefined });
  });

  it('pilot sender never returns the code, whatever the environment', async () => {
    const sender = new OperatorOtpSender();
    for (const env of ['development', 'test', 'production']) {
      vi.stubEnv('NODE_ENV', env);
      const delivery = await sender.send('9876543210', '123456');
      expect(delivery).toEqual({ channel: 'operator' });
      expect(JSON.stringify(delivery)).not.toContain('123456');
    }
  });

  it('chooses the sender from the setting', () => {
    expect(otpSenderFor(undefined, 'development')).toBeInstanceOf(ConsoleOtpSender);
    expect(otpSenderFor('console', 'test')).toBeInstanceOf(ConsoleOtpSender);
    expect(otpSenderFor('operator', 'production')).toBeInstanceOf(OperatorOtpSender);
    expect(otpSenderFor('operator', 'development')).toBeInstanceOf(OperatorOtpSender);
  });

  it('refuses the development sender in production, and a sender that is not built', () => {
    expect(() => otpSenderFor('console', 'production')).toThrow(/not allowed in production/);
    expect(() => otpSenderFor(undefined, 'production')).toThrow(/not allowed in production/);
    expect(() => otpSenderFor('sms', 'production')).toThrow(/not implemented yet/);
  });
});
