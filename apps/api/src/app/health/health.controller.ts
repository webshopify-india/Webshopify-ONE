import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import type { DbHandle } from '@webshopify-one/core';
import { Public } from '../auth/public.decorator';
import { DB } from '../db/db.module';

/** Build version in CalVer (Docs/Plan/Release-Plan.md); set by CI, "dev" locally. */
const APP_VERSION = process.env['APP_VERSION'] ?? 'dev';

@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  /** Liveness: the process answers. */
  @Get()
  live() {
    return { status: 'ok', service: 'api', version: APP_VERSION, time: new Date().toISOString() };
  }

  /** Readiness: the database answers. */
  @Get('ready')
  async ready() {
    try {
      await this.handle.pool.query('select 1');
    } catch (error) {
      throw new ServiceUnavailableException({ status: 'not-ready', database: 'unreachable', detail: (error as Error).message });
    }
    return { status: 'ready', database: 'ok' };
  }
}
