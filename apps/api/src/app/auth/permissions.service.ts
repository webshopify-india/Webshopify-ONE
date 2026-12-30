import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { membership, rolePermission, withTenant, type DbHandle, type TenantContext } from '@webshopify-one/core';
import { and, eq, inArray } from 'drizzle-orm';
import { DB } from '../db/db.module';

/**
 * Role-based permission checks (Multi-Tenant-Architecture §4). Owners hold
 * every permission; other roles are looked up in core.role_permission.
 * Devices carry no role: device-facing routes check the principal kind instead.
 */
@Injectable()
export class PermissionsService {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  async has(ctx: TenantContext, permission: string): Promise<boolean> {
    if (!ctx.userId) return false;
    const userId = ctx.userId;
    return withTenant(this.handle.db, ctx, async (tx) => {
      const [m] = await tx
        .select({ role: membership.role })
        .from(membership)
        .where(and(eq(membership.orgId, ctx.orgId), eq(membership.userId, userId), eq(membership.status, 'active')));
      if (!m) return false;
      if (m.role === 'owner') return true;
      const rows = await tx
        .select({ permission: rolePermission.permission })
        .from(rolePermission)
        .where(and(eq(rolePermission.role, m.role), inArray(rolePermission.permission, [permission, '*'])));
      return rows.length > 0;
    });
  }

  async require(ctx: TenantContext, permission: string): Promise<void> {
    if (!(await this.has(ctx, permission))) {
      throw new ForbiddenException(`Missing permission ${permission}`);
    }
  }
}
