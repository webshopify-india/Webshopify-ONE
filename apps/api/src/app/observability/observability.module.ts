import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { RequestIdExceptionFilter } from './request-id.filter';

/** Cross-cutting observability: request-id error answers (logs are configured on the Fastify instance). */
@Module({
  providers: [{ provide: APP_FILTER, useClass: RequestIdExceptionFilter }],
})
export class ObservabilityModule {}
