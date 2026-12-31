import { Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { requireTenant } from '../tenant/tenant-context';
import { ReportsService, type GstQuery } from './reports.service';

@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /** A month or a quarter in the tables of GSTR-1. */
  @Get('gst')
  gst(@Query() query: GstQuery) {
    return this.reports.gst(requireTenant(), query);
  }

  /** The same as an Excel file. A POST, as it is written down who took it; also in a read-only account: the figures are the shop's. */
  @AllowWhenReadOnly()
  @Post('gst/excel')
  @HttpCode(200)
  async excel(@Query() query: GstQuery) {
    const { name, file } = await this.reports.gstWorkbook(requireTenant(), query);
    return { name, base64: file.toString('base64') };
  }
}
