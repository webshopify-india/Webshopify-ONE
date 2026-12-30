import { Global, Module } from '@nestjs/common';
import { BranchAccessService } from './branch-access.service';
import { BranchesController } from './branches.controller';
import { BranchesService } from './branches.service';

/**
 * Branches, and the one place that says where a caller may act inside the shop.
 * Global, because every module that keeps something by branch asks BranchAccessService.
 */
@Global()
@Module({ controllers: [BranchesController], providers: [BranchesService, BranchAccessService], exports: [BranchAccessService] })
export class BranchesModule {}
