import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { BroughtIn, CounterMessage } from '@webshopify-one/contracts';
import { terminal, withTenant, type DbHandle, type TenantContext } from '@webshopify-one/core';
import { publicKeyFrom, readLine, unseal } from '@webshopify-one/pos/rescue';
import { eq } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { BillsService } from '../counter/bills.service';
import { RescueKey } from '../counter/rescue-key';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Bills of a counter that cannot send them any more, from its second copy (ADR-028, ISS-081). They go the way of all bills:
 * once each, with their stock, under the counter that made them, also when that counter was removed.
 */
@Injectable()
export class RescueService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly access: BranchAccessService,
    private readonly bills: BillsService,
    private readonly audit: AuditService,
    private readonly key: RescueKey,
  ) {}

  async bringIn(ctx: TenantContext, sent: unknown): Promise<BroughtIn> {
    await this.permissions.require(ctx, 'sales.bill.rescue');
    if (!Array.isArray(sent) || sent.length > 100 || !sent.every((l) => typeof l === 'string')) throw new BadRequestException('lines must be a list of at most 100');
    const out: BroughtIn = { taken: 0, known: 0, refused: 0, unreadable: 0, notOurs: 0 };
    const byCounter = new Map<string, CounterMessage[]>();
    const keys = new Map<string, { branchId: string; publicKey: string | null } | null>();
    for (const text of sent as string[]) {
      const line = readLine(text);
      if (!line || !UUID.test(line.t)) {
        out.unreadable++;
        continue;
      }
      // Another shop's counter is not found here: the database shows this shop's only.
      if (!keys.has(line.t)) keys.set(line.t, await this.counter(ctx, line.t));
      const counter = keys.get(line.t);
      if (!counter || line.k !== this.key.name) {
        out.notOurs++;
        continue;
      }
      const message = counter.publicKey?.startsWith('ed25519:') ? this.open(line, counter.publicKey) : null;
      if (message && /^[\w:.-]{1,80}$/.test(message.key)) byCounter.set(line.t, [...(byCounter.get(line.t) ?? []), message]);
      else out.unreadable++;
    }
    for (const [terminalId, messages] of byCounter) {
      const { branchId } = keys.get(terminalId) as { branchId: string };
      const answers = await this.bills.take({ orgId: ctx.orgId, terminalId, branchId }, messages);
      for (const a of answers) out[a.status === 'applied' ? 'taken' : a.status === 'duplicate' ? 'known' : 'refused']++;
      // One that got no answer failed for a reason of ours: the person tries again, and nothing is taken twice.
      if (answers.length < messages.length) throw new Error('not every bill was dealt with');
      await withTenant(this.handle.db, ctx, (tx) => this.audit.record(tx, ctx, { entity: 'terminal', entityId: terminalId, action: 'bills_brought_in', after: { lines: messages.length, taken: answers.filter((a) => a.status === 'applied').length } }));
    }
    return out;
  }

  private open(line: NonNullable<ReturnType<typeof readLine>>, publicKey: string) {
    try {
      return unseal(line, this.key.private, publicKeyFrom(publicKey.slice('ed25519:'.length)));
    } catch {
      return null;
    }
  }

  private counter(ctx: TenantContext, terminalId: string) {
    return withTenant(this.handle.db, ctx, async (tx) => {
      const [t] = await tx.select({ branchId: terminal.branchId, publicKey: terminal.devicePublicKey }).from(terminal).where(eq(terminal.id, terminalId));
      if (t) await this.access.require(tx, ctx, t.branchId);
      return t ?? null;
    });
  }
}
