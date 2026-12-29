import { Body, Controller, Get, HttpCode, Patch, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getPrincipal, requireUser } from '../tenant/tenant-context';
import { SESSION_COOKIE } from './auth.guard';
import { AuthService } from './auth.service';
import { Public } from './public.decorator';
import { TTL } from './tokens';

@Controller('auth')
export class AuthController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService,
  ) {
    this.secureCookies = config.get('NODE_ENV') === 'production';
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
    reply.setCookie(SESSION_COOKIE, signedIn.token, {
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
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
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
