import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { BranchesModule } from './branches/branches.module';
import { CatalogueModule } from './catalogue/catalogue.module';
import { CounterModule } from './counter/counter.module';
import { DbModule } from './db/db.module';
import { HealthModule } from './health/health.module';
import { InventoryModule } from './inventory/inventory.module';
import { PurchasesModule } from './purchases/purchases.module';
import { ObservabilityModule } from './observability/observability.module';
import { OrganisationsModule } from './organisations/organisations.module';
import { PlatformModule } from './platform/platform.module';
import { ExportsModule } from './exports/exports.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { LedgerModule } from './ledger/ledger.module';
import { ReportsModule } from './reports/reports.module';
import { SalesModule } from './sales/sales.module';
import { CustomersModule } from './customers/customers.module';
import { SettingsModule } from './settings/settings.module';
import { SitesModule } from './sites/sites.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { TerminalsModule } from './terminals/terminals.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ObservabilityModule,
    DbModule,
    PlatformModule,
    AuthModule,
    SubscriptionsModule,
    HealthModule,
    OrganisationsModule,
    BranchesModule,
    TerminalsModule,
    CounterModule,
    UsersModule,
    SettingsModule,
    CustomersModule,
    CatalogueModule,
    InventoryModule,
    PurchasesModule,
    SalesModule,
    ReportsModule,
    LedgerModule,
    DashboardModule,
    ExportsModule,
    SitesModule,
  ],
})
export class AppModule {}
