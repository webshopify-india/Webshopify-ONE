import { Controller, Get, Module, Query } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /** Today, at one branch or at all of the caller's. */
  @Get()
  today(@Query('branchId') branchId?: string) {
    return this.dashboard.today(requireTenant(), branchId);
  }
}

@Module({ controllers: [DashboardController], providers: [DashboardService] })
export class DashboardModule {}
