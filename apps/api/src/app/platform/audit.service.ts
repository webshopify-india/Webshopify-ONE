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
    await tx.insert(auditLog).values({
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      terminalId: ctx.terminalId,
      entity: entry.entity,
      entityId: entry.entityId,
      action: entry.action,
      reason: entry.reason,
      before: entry.before,
      after: entry.after,
    });
  }
}
