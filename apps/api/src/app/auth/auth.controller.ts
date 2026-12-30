import { Body, Controller, Get, HttpCode, Patch, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getPrincipal, requireUser } from '../tenant/tenant-context';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { sessionCookieName } from './auth.guard';
import { AuthService } from './auth.service';
import { Public } from './public.decorator';
import { TTL } from './tokens';

/** Signing in and out and a person's own profile work whatever state the account is in. */
@AllowWhenReadOnly()
@Controller('auth')
export class AuthController {
  private readonly secureCookies: boolean;
  private readonly cookieName: string;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService,
  ) {
    this.secureCookies = config.get('NODE_ENV') === 'production';
    this.cookieName = sessionCookieName(this.secureCookies);
  }

  /** Send a one-time code to a phone. Rate-limited per number. */
  @Public()
  @Post('otp/request')
  @HttpCode(200)
  async requestOtp(@Body() body: Record<string, unknown>, @Req() request: FastifyRequest) {
    return this.auth.requestOtp(body?.['phone'], request.ip);
  }

  /** Verify the code: opens a session, sets the cookie and returns the token for non-browser clients. */
  @Public()
  @Post('otp/verify')
  @HttpCode(200)
  async verifyOtp(@Body() body: Record<string, unknown>, @Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const signedIn = await this.auth.verifyOtp(body?.['challengeId'], body?.['code'], {
      userAgent: request.headers['user-agent'],
      ip: request.ip,
      preferredLanguage: body?.['preferredLanguage'],
    });
    reply.setCookie(this.cookieName, signedIn.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.secureCookies,
      path: '/',
      maxAge: Math.floor(TTL.sessionMs / 1000),
    });
    return signedIn;
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Res({ passthrough: true }) reply: FastifyReply) {
    const principal = getPrincipal();
    if (principal.sessionId) await this.auth.logout(principal.sessionId);
    reply.clearCookie(this.cookieName, { path: '/', httpOnly: true, sameSite: 'lax', secure: this.secureCookies });
  }

  /** The signed-in person, their organisations and the one selected for this request. */
  @Get('me')
  async me() {
    const principal = requireUser();
    const me = await this.auth.me(principal.userId);
    return { ...me, selectedOrgId: principal.orgId ?? null };
  }

  /** Update the signed-in person's own name or preferred language (ta or en). */
  @Patch('me')
  async updateMe(@Body() body: Record<string, unknown>) {
    const principal = requireUser();
    return this.auth.updateMe(principal.userId, body);
  }
}
