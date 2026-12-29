import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { REQUEST_ID_HEADER } from './request-id';

/**
 * Every error answer is JSON and carries the request id, so a person on the
 * phone with support can quote it. Expected errors (4xx) keep Nest's body;
 * unexpected ones (5xx) are logged with their stack on the request's logger
 * and answered without internal detail.
 */
@Catch()
export class RequestIdExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const reply = http.getResponse<FastifyReply>();
    const request = http.getRequest<FastifyRequest>();
    const requestId = request?.id;

    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const raw = exception instanceof HttpException ? exception.getResponse() : { statusCode: status, message: 'Internal server error' };
    const body: Record<string, unknown> = typeof raw === 'string' ? { statusCode: status, message: raw } : { statusCode: status, ...(raw as object) };

    if (status >= 500) {
      request?.log?.error({ err: exception, statusCode: status }, 'request failed');
    }
    reply.status(status).header(REQUEST_ID_HEADER, requestId).send({ ...body, requestId });
  }
}
