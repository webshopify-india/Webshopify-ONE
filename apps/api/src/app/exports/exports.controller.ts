import { Body, Controller, Get, HttpCode, Post, StreamableFile } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { requireTenant } from '../tenant/tenant-context';
import { ExportsService } from './exports.service';

/** All data of the shop to take away, also when the account has run out: it is the shop's. */
@Controller('exports')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Get()
  list() {
    return this.exports.list(requireTenant());
  }

  @AllowWhenReadOnly()
  @Post()
  @HttpCode(201)
  ask() {
    return this.exports.ask(requireTenant());
  }

  /** The file, for whoever has the ticket: a form of the page sends it, as a browser saves only what it asked for itself. */
  @Public()
  @AllowWhenReadOnly()
  @Post('file')
  @HttpCode(200)
  async file(@Body() body: { ticket?: unknown } | undefined): Promise<StreamableFile> {
    const { name, file } = await this.exports.open(body?.ticket);
    return new StreamableFile(file, { type: 'application/zip', disposition: `attachment; filename="${name}"` });
  }
}
