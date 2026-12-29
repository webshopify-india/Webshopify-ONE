import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app/app.module';
import { fastifyOptions, installRequestHooks } from './app/observability/fastify-setup';
import { PinoNestLogger } from './app/observability/nest-logger';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(fastifyOptions()), { bufferLogs: true });
  const instance = app.getHttpAdapter().getInstance();
  const logger = new PinoNestLogger(instance.log);
  app.useLogger(logger);
  app.setGlobalPrefix('api/v1');
  await app.register(helmet);
  await app.register(cookie);
  app.enableShutdownHooks();
  installRequestHooks(instance);

  const port = Number(process.env['PORT'] ?? 3000);
  await app.listen(port, '0.0.0.0');

  // Set when Nx waits for this server to be ready
  if (process.env['NX_READY_SIGNAL_SOCKET']) {
    try {
      const load = new Function('s', 'return import(s)') as (s: string) => Promise<{ emitReadySignal(server: unknown): boolean }>;
      (await load('@nx/js/ready-signal')).emitReadySignal(app.getHttpServer());
    } catch {
      // @nx/js isn't installed
    }
  }
  logger.log({ port, prefix: 'api/v1', env: process.env['NODE_ENV'] ?? 'development' }, 'Bootstrap');
}

bootstrap();
