import { ArgumentsHost, BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { RequestIdExceptionFilter } from './request-id.filter';

function harness() {
  const reply = { status: vi.fn().mockReturnThis(), header: vi.fn().mockReturnThis(), send: vi.fn() };
  const request = { id: 'req-0000001', log: { error: vi.fn() } };
  const host = { switchToHttp: () => ({ getResponse: () => reply, getRequest: () => request }) } as unknown as ArgumentsHost;
  return { reply, request, host };
}

describe('RequestIdExceptionFilter', () => {
  it('keeps the body of an expected error and adds the request id, without logging', () => {
    const { reply, request, host } = harness();
    new RequestIdExceptionFilter().catch(new NotFoundException('Terminal not found'), host);
    expect(reply.status).toHaveBeenCalledWith(404);
    expect(reply.header).toHaveBeenCalledWith('x-request-id', 'req-0000001');
    expect(reply.send).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404, message: 'Terminal not found', requestId: 'req-0000001' }));
    expect(request.log.error).not.toHaveBeenCalled();
  });

  it('spreads structured validation errors into the body', () => {
    const { reply, host } = harness();
    const errors = [{ field: 'code', message: 'One to eight letters or digits' }];
    new RequestIdExceptionFilter().catch(new BadRequestException({ message: 'Validation failed', errors }), host);
    expect(reply.send).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400, message: 'Validation failed', errors, requestId: 'req-0000001' }));
  });

  it('answers an unexpected error with 500, no internal detail, and logs it with the stack', () => {
    const { reply, request, host } = harness();
    const boom = new Error('connection reset by peer at 10.0.0.7');
    new RequestIdExceptionFilter().catch(boom, host);
    expect(reply.status).toHaveBeenCalledWith(500);
    const body = reply.send.mock.calls[0][0] as Record<string, unknown>;
    expect(body).toEqual({ statusCode: 500, message: 'Internal server error', requestId: 'req-0000001' });
    expect(JSON.stringify(body)).not.toContain('10.0.0.7');
    expect(request.log.error).toHaveBeenCalledWith(expect.objectContaining({ err: boom, statusCode: 500 }), 'request failed');
  });
});
