import { LogController, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { SITE_PICTURE_BYTES_MAX } from '@webshopify-one/contracts';
import { openRequestContext } from '../tenant/tenant-context';
import { LOG_REDACT_PATHS, REQUEST_ID_HEADER, requestIdFrom } from './request-id';

export interface FastifySetupOptions {
  /** pino level; defaults to LOG_LEVEL or info. */
  level?: string;
  /** Where log lines go; defaults to stdout. Tests pass a memory stream. */
  stream?: NodeJS.WritableStream;
}

/**
 * Fastify options shared by the server and the test harness: one JSON log
 * line per request with `requestId`, credentials redacted, the caller's
 * `x-request-id` honoured when it is well-formed.
 */
export function fastifyOptions(options: FastifySetupOptions = {}): FastifyServerOptions {
  return {
    trustProxy: true,
    genReqId: (request) => requestIdFrom(request.headers[REQUEST_ID_HEADER]),
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    logger: {
      level: options.level ?? process.env['LOG_LEVEL'] ?? 'info',
      redact: { paths: LOG_REDACT_PATHS, censor: '[redacted]' },
      base: { service: 'api', version: process.env['APP_VERSION'] ?? 'dev' },
      ...(options.stream ? { stream: options.stream } : {}),
    },
  };
}

/** Per-request hooks: open the principal store and return the request id to the caller. Pictures arrive as they are. */
export function installRequestHooks(instance: FastifyInstance): void {
  instance.addHook('onRequest', (request, reply, done) => {
    openRequestContext();
    reply.header(REQUEST_ID_HEADER, request.id);
    done();
  });
  instance.addContentTypeParser(['image/jpeg', 'image/png', 'image/webp'], { parseAs: 'buffer', bodyLimit: SITE_PICTURE_BYTES_MAX }, (_request, body, done) => done(null, body));
}

/** Add tenant context to the request's log bindings once the guard knows who is calling. */
export function bindLogContext(request: { log: unknown }, context: Record<string, string | undefined>): void {
  const log = request.log as { setBindings?: (bindings: Record<string, string>) => void } | undefined;
  if (!log?.setBindings) return;
  const bindings: Record<string, string> = {};
  for (const [key, value] of Object.entries(context)) if (value) bindings[key] = value;
  if (Object.keys(bindings).length) log.setBindings(bindings);
}
