import { BadRequestException, Controller, Get, HttpCode, Inject, Post, Query } from '@nestjs/common';
import { withTenant, type DbHandle } from '@webshopify-one/core';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';
import { SettingsService } from '../settings/settings.service';
import { requireTenant } from '../tenant/tenant-context';
import { PermissionsService } from './permissions.service';

/** For the engine: in whose name a request is made, and by whom. */
interface Who {
  orgId: string;
  userId: string | null;
  also: boolean;
  /** Asked with `at`: the branches a list may show, null for all of them. */
  branches?: readonly string[] | null;
  /** Asked with `setting`: its value in force. */
  setting?: unknown;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * May whoever asks do this, in the shop they have chosen? The engine passes a request's credentials on and is told who it
 * is from (ADR-054): the rules of signing in, of roles and of read-only accounts stand here and nowhere else. It tells a
 * caller only about themselves. Asked with GET to read; with POST to change something, which an account that has run out
 * may not (WriteAccessInterceptor). Without `do` every member and every counter of the shop may; `also` names something
 * the answer depends on, such as seeing what an item cost (ADR-057). `at` names a branch, or none when it is empty, and is
 * answered with the branches the caller may be shown, or refused where they do not work there; `setting` names one of the
 * shop's settings, which every member may read (ADR-058).
 */
@Controller('may')
export class MayController {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly access: BranchAccessService,
    private readonly settings: SettingsService,
  ) {}

  @Get()
  async read(@Query('do') permission?: string, @Query('also') also?: string, @Query('at') at?: string, @Query('setting') setting?: string): Promise<Who> {
    if (at && !UUID.test(at)) throw new BadRequestException('at must be a UUID');
    const who = await this.answer(permission, also);
    if (at === undefined && setting === undefined) return who;
    const ctx = requireTenant();
    return withTenant(this.handle.db, ctx, async (tx) => ({
      ...who,
      ...(at === undefined ? {} : { branches: await this.access.within(tx, ctx, at || undefined) }),
      ...(setting === undefined ? {} : { setting: await this.settings.getIn(tx, ctx.orgId, setting) }),
    }));
  }

  @Post()
  @HttpCode(200)
  change(@Query('do') permission?: string, @Query('also') also?: string): Promise<Who> {
    if (!permission) throw new BadRequestException('do must name a permission');
    return this.answer(permission, also);
  }

  private async answer(permission: string | undefined, also: string | undefined): Promise<Who> {
    const ctx = requireTenant();
    for (const named of [permission, also]) if (named !== undefined && !/^[a-z]+(\.[a-z_]+){2}$/.test(named)) throw new BadRequestException('do and also must name a permission');
    if (permission) await this.permissions.require(ctx, permission);
    return { orgId: ctx.orgId, userId: ctx.userId ?? null, also: also ? await this.permissions.has(ctx, also) : false };
  }
}
