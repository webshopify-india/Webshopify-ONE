import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { SettingsService } from './settings.service';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  all() {
    return this.settings.all(requireTenant());
  }

  @Put(':key')
  set(@Param('key') key: string, @Body() body: Record<string, unknown> | undefined) {
    return this.settings.set(requireTenant(), key, body?.['value']);
  }
}
