import { BadRequestException, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { PermissionsService } from './permissions.service';

/**
 * May whoever asks do this, in the shop they have chosen? The engine passes a request's credentials on and is told who it
 * is from (ADR-054): the rules of signing in, of roles and of read-only accounts stand here and nowhere else. It tells a
 * caller only about themselves. Asked with GET to read; with POST to change something, which an account that has run out
 * may not (WriteAccessInterceptor).
 */
@Controller('may')
export class MayController {
  constructor(private readonly permissions: PermissionsService) {}

  @Get()
  read(@Query('do') permission?: string) {
    return this.answer(permission);
  }

  @Post()
  @HttpCode(200)
  change(@Query('do') permission?: string) {
    return this.answer(permission);
  }

  private async answer(permission: string | undefined): Promise<{ orgId: string; userId: string | null }> {
    const ctx = requireTenant();
    if (!permission || !/^[a-z]+(\.[a-z_]+){2}$/.test(permission)) throw new BadRequestException('do must name a permission');
    await this.permissions.require(ctx, permission);
    return { orgId: ctx.orgId, userId: ctx.userId ?? null };
  }
}
