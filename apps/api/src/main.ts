import helmet from '@fastify/helmet';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app/app.module';
import { tenantFromHeaders, tenantStorage } from './app/tenant/tenant-context';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter({ trustProxy: true }));
  app.setGlobalPrefix('api/v1');
  await app.register(helmet);
  app.enableShutdownHooks();

  // Tenant context per request. Until authentication lands (M05), development
  // reads x-org-id / x-user-id / x-terminal-id headers; production ignores them.
  const devHeaders =
    process.env['TENANT_SOURCE'] === 'dev-headers' || (process.env['NODE_ENV'] ?? 'development') !== 'production';
  const fastify = app.getHttpAdapter().getInstance();
  fastify.addHook('onRequest', (request, _reply, done) => {
    tenantStorage.enterWith(devHeaders ? tenantFromHeaders(request.headers as Record<string, unknown>) : {});
    done();
  });

  const port = Number(process.env['PORT'] ?? 3000);
  await app.listen(port, '0.0.0.0');

  // Set when Nx waits for this server to be ready
  if (process.env['NX_READY_SIGNAL_SOCKET']) {
    try {
      const load = new Function('s', 'return import(s)') as (
        s: string,
      ) => Promise<{ emitReadySignal(server: unknown): boolean }>;
      (await load('@nx/js/ready-signal')).emitReadySignal(app.getHttpServer());
    } catch {
      // @nx/js isn't installed
    }
  }
  Logger.log(`API listening on http://localhost:${port}/api/v1 (tenant source: ${devHeaders ? 'dev headers' : 'auth'})`);
}

bootstrap();
