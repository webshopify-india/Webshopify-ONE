import { Controller, Get, Inject, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { DbHandle } from '@webshopify-one/core';
import { Public } from '../auth/public.decorator';
import { DB } from '../db/db.module';

/** Build version in CalVer (Docs/Plan/Release-Plan.md); set by CI, "dev" locally. */
const APP_VERSION = process.env['APP_VERSION'] ?? 'dev';
const startedAt = Date.now();

@Public()
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  /** Liveness: the process answers. */
  @Get()
  live() {
    return { status: 'ok', service: 'api', version: APP_VERSION, uptimeSeconds: Math.round((Date.now() - startedAt) / 1000), time: new Date().toISOString() };
  }

  /** Readiness: the database answers, with the round-trip time so a slow database is visible before it is down. */
  @Get('ready')
  async ready() {
    const started = process.hrtime.bigint();
    try {
      await this.handle.pool.query('select 1');
    } catch (error) {
      // Anyone can call this endpoint: the database's own words go to the log, and to the caller only outside production.
      const detail = (error as Error).message;
      this.logger.error(`Database not reachable: ${detail}`);
      throw new ServiceUnavailableException({ status: 'not-ready', database: 'unreachable', ...(process.env['NODE_ENV'] === 'production' ? {} : { detail }) });
    }
    const latencyMs = Number(process.hrtime.bigint() - started) / 1e6;
    return {
      status: 'ready',
      version: APP_VERSION,
      database: { status: 'ok', latencyMs: Math.round(latencyMs * 10) / 10, pool: { total: this.handle.pool.totalCount, idle: this.handle.pool.idleCount, waiting: this.handle.pool.waitingCount } },
    };
  }
}
