import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';
import { SumsController } from './sums.controller';
import { EntitlementsService } from './entitlements.service';

/** Cross-cutting tenant services every module uses: audit trail and plan entitlements. */
@Global()
@Module({ controllers: [SumsController], providers: [AuditService, EntitlementsService], exports: [AuditService, EntitlementsService] })
export class PlatformModule {}
