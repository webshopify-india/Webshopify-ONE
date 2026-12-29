import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { DbModule } from './db/db.module';
import { HealthModule } from './health/health.module';
import { OrganisationsModule } from './organisations/organisations.module';
import { PlatformModule } from './platform/platform.module';
import { TerminalsModule } from './terminals/terminals.module';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, PlatformModule, AuthModule, HealthModule, OrganisationsModule, TerminalsModule],
})
export class AppModule {}
