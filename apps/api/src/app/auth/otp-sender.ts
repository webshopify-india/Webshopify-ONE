import { Injectable, Logger } from '@nestjs/common';

export interface OtpDelivery {
  channel: 'console' | 'sms';
  /** Only outside production, so tests and local sign-in can read the code. */
  devCode?: string;
}

export interface OtpSender {
  send(phone: string, code: string): Promise<OtpDelivery>;
}

export const OTP_SENDER = Symbol('OTP_SENDER');

/** Development sender: writes the code to the API log. Refused in production (auth.module). */
@Injectable()
export class ConsoleOtpSender implements OtpSender {
  private readonly logger = new Logger('OTP');

  async send(phone: string, code: string): Promise<OtpDelivery> {
    const masked = `${phone.slice(0, 2)}xxxxxx${phone.slice(-2)}`;
    this.logger.log(`One-time code for ${masked}: ${code}`);
    return { channel: 'console', devCode: process.env['NODE_ENV'] === 'production' ? undefined : code };
  }
}
