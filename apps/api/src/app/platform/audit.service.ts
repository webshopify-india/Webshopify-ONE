import { Injectable } from '@nestjs/common';
import { auditLog, type TenantContext, type Tx } from '@webshopify-one/core';

export interface AuditEntry {
  entity: string;
  entityId: string;
  action: 'create' | 'update' | 'delete' | 'void' | 'register' | 'deactivate' | 'override' | string;
  reason?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

/**
 * Append-only audit trail (AC-ADMIN-004). Called inside the same transaction
 * as the change it records, with the tenant context that performed it, so a
 * rolled-back change leaves no audit row and a committed change never lacks one.
 */
@Injectable()
export class AuditService {
  async record(tx: Tx, ctx: TenantContext, entry: AuditEntry): Promise<void> {
    await this.recordAll(tx, ctx, [entry]);
  }

  /** Many at once, as an import makes them. */
  async recordAll(tx: Tx, ctx: TenantContext, entries: readonly AuditEntry[]): Promise<void> {
    for (let at = 0; at < entries.length; at += 1000) {
      await tx.insert(auditLog).values(
        entries.slice(at, at + 1000).map((entry) => ({
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          terminalId: ctx.terminalId,
          entity: entry.entity,
          entityId: entry.entityId,
          action: entry.action,
          reason: entry.reason,
          before: entry.before,
          after: entry.after,
        })),
      );
    }
  }
}
