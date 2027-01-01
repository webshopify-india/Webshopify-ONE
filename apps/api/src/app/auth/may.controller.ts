import { BadRequestException, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { PermissionsService } from './permissions.service';

/** For the engine: in whose name a request is made, and by whom. */
interface Who {
  orgId: string;
  userId: string | null;
  also: boolean;
}

/**
 * May whoever asks do this, in the shop they have chosen? The engine passes a request's credentials on and is told who it
 * is from (ADR-054): the rules of signing in, of roles and of read-only accounts stand here and nowhere else. It tells a
 * caller only about themselves. Asked with GET to read; with POST to change something, which an account that has run out
 * may not (WriteAccessInterceptor). Without `do` every member and every counter of the shop may; `also` names something
 * the answer depends on, such as seeing what an item cost (ADR-057).
 */
@Controller('may')
export class MayController {
  constructor(private readonly permissions: PermissionsService) {}

  @Get()
  read(@Query('do') permission?: string, @Query('also') also?: string): Promise<Who> {
    return this.answer(permission, also);
  }

  @Post()
  @HttpCode(200)
  change(@Query('do') permission?: string): Promise<Who> {
    if (!permission) throw new BadRequestException('do must name a permission');
    return this.answer(permission, undefined);
  }

  private async answer(permission: string | undefined, also: string | undefined): Promise<Who> {
    const ctx = requireTenant();
    for (const named of [permission, also]) if (named !== undefined && !/^[a-z]+(\.[a-z_]+){2}$/.test(named)) throw new BadRequestException('do and also must name a permission');
    if (permission) await this.permissions.require(ctx, permission);
    return { orgId: ctx.orgId, userId: ctx.userId ?? null, also: also ? await this.permissions.has(ctx, also) : false };
  }
}
