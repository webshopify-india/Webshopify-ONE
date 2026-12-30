import { Injectable, Logger } from '@nestjs/common';

export interface OtpDelivery {
  /** How the code reaches the person: the page says so, and never promises an SMS that is not sent. */
  channel: 'console' | 'operator' | 'sms';
  /** Only with the development sender and only outside production, so tests and local sign-in can read the code. */
  devCode?: string;
}

export interface OtpSender {
  send(phone: string, code: string): Promise<OtpDelivery>;
}

export const OTP_SENDER = Symbol('OTP_SENDER');

/** The number as it appears in a log: enough to tell two requests apart, not enough to call it. */
export function maskPhone(phone: string): string {
  return `${phone.slice(0, 2)}xxxxxx${phone.slice(-2)}`;
}

/** Development sender: writes the code to the API log and returns it to the page. Refused in production. */
@Injectable()
export class ConsoleOtpSender implements OtpSender {
  private readonly logger = new Logger('OTP');

  async send(phone: string, code: string): Promise<OtpDelivery> {
    this.logger.log(`One-time code for ${maskPhone(phone)}: ${code}`);
    return { channel: 'console', devCode: process.env['NODE_ENV'] === 'production' ? undefined : code };
  }
}

/**
 * Pilot sender (ADR-014): the code is written to the API log and the operator passes it on to the person,
 * so an owner-run pilot can start before the SMS sender is registered. The code never leaves the server in
 * a response, so someone who asks for a code for another person's number cannot read it.
 */
@Injectable()
export class OperatorOtpSender implements OtpSender {
  private readonly logger = new Logger('OTP');

  constructor() {
    this.logger.warn('OTP_PROVIDER=operator: sign-in codes are written to this log for the operator to pass on. Pilot use only; register the SMS sender before sign-up opens to the public.');
  }

  async send(phone: string, code: string): Promise<OtpDelivery> {
    this.logger.log(`One-time code for ${maskPhone(phone)}: ${code} (pass it on to the person; valid for 10 minutes)`);
    return { channel: 'operator' };
  }
}

/** Chooses the sender from the setting `OTP_PROVIDER`; stops the API at start when the choice is not safe or not built. */
export function otpSenderFor(provider: string | undefined, nodeEnv: string | undefined): OtpSender {
  const name = provider ?? 'console';
  if (name === 'console') {
    if (nodeEnv === 'production') {
      throw new Error('OTP_PROVIDER=console is not allowed in production (it returns the code to the page). Use "operator" for an owner-run pilot.');
    }
    return new ConsoleOtpSender();
  }
  if (name === 'operator') return new OperatorOtpSender();
  throw new Error(`OTP_PROVIDER "${name}" is not implemented yet (SMS via a DLT-registered sender arrives with WSO-020b)`);
}
