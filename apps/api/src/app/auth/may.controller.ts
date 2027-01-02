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
  /** Asked with `at`: whether they work at every branch, whichever one was named. */
  everywhere?: boolean;
  /** Asked with `can`: which of these they may do. */
  can?: string[];
  /** Asked with `setting`: its value in force. */
  setting?: unknown;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const named = (permission: string) => /^[a-z]+(\.[a-z_]+){1,2}$/.test(permission);

/**
 * May whoever asks do this, in the shop they have chosen? The engine passes a request's credentials on and is told who it
 * is from (ADR-054): the rules of signing in, of roles and of read-only accounts stand here and nowhere else. It tells a
 * caller only about themselves. Asked with GET to read; with POST to change something, which an account that has run out
 * may not (WriteAccessInterceptor). Without `do` every member and every counter of the shop may; `also` names something
 * the answer depends on, such as seeing what an item cost (ADR-057). `at` names a branch, or none when it is empty, and is
 * answered with the branches the caller may be shown, or refused where they do not work there; `setting` names one of the
 * shop's settings, which every member may read (ADR-058). `do` and `can` may name several with commas: all of `do` are asked
 * for, and of `can` it is told which they may (ADR-060).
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
  async read(@Query('do') permission?: string, @Query('also') also?: string, @Query('at') at?: string, @Query('setting') setting?: string, @Query('can') can?: string): Promise<Who> {
    if (at && !UUID.test(at)) throw new BadRequestException('at must be a UUID');
    const several = (can ?? '').split(',').filter(Boolean);
    if (!several.every(named)) throw new BadRequestException('can must name permissions');
    const ctx = requireTenant();
    const who = await this.answer(permission, also);
    if (can !== undefined) {
      who.can = [];
      for (const p of several) if (await this.permissions.has(ctx, p)) who.can.push(p);
    }
    if (at === undefined && setting === undefined) return who;
    return withTenant(this.handle.db, ctx, async (tx) => ({
      ...who,
      ...(at === undefined ? {} : { branches: await this.access.within(tx, ctx, at || undefined), everywhere: (await this.access.within(tx, ctx)) === null }),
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
    const all = permission === undefined ? [] : permission.split(',');
    if (![...all, ...(also === undefined ? [] : [also])].every(named)) throw new BadRequestException('do and also must name a permission');
    for (const p of all) await this.permissions.require(ctx, p);
    return { orgId: ctx.orgId, userId: ctx.userId ?? null, also: also ? await this.permissions.has(ctx, also) : false };
  }
}
