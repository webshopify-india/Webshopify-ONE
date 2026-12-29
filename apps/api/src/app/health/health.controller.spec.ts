import { ServiceUnavailableException } from '@nestjs/common';
import type { DbHandle } from '@webshopify-one/core';
import { describe, expect, it } from 'vitest';
import { HealthController } from './health.controller';

function handleWith(query: () => Promise<unknown>): DbHandle {
  return { pool: { query } as unknown as DbHandle['pool'], db: {} as DbHandle['db'], close: async () => undefined };
}

describe('HealthController', () => {
  it('reports liveness without touching the database', () => {
    const controller = new HealthController(handleWith(() => Promise.reject(new Error('must not be called'))));
    const body = controller.live();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('api');
    expect(typeof body.time).toBe('string');
  });

  it('reports ready with the database round-trip time when the database answers', async () => {
    const controller = new HealthController(handleWith(() => Promise.resolve({ rows: [{ '?column?': 1 }] })));
    const body = await controller.ready();
    expect(body).toMatchObject({ status: 'ready', database: { status: 'ok' } });
    expect(typeof body.database.latencyMs).toBe('number');
    expect(body.database.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('reports not ready when the database fails', async () => {
    const controller = new HealthController(handleWith(() => Promise.reject(new Error('connection refused'))));
    await expect(controller.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
