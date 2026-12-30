import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createDb, type DbHandle } from '@webshopify-one/core';

/** Injection token for the database handle (pool + Drizzle client). */
export const DB = Symbol('DB');

@Global()
@Module({
  providers: [
    {
      provide: DB,
      inject: [ConfigService],
      useFactory: (config: ConfigService): DbHandle =>
        createDb(config.getOrThrow<string>('DATABASE_URL'), { max: Number(config.get('DATABASE_POOL_MAX') ?? 10) }),
    },
  ],
  exports: [DB],
})
export class DbModule implements OnModuleDestroy {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  async onModuleDestroy(): Promise<void> {
    await this.handle.close();
  }
}
