import { Module } from '@nestjs/common';
import { BarcodesService } from './barcodes.service';
import { CatalogueController } from './catalogue.controller';
import { CatalogueService } from './catalogue.service';

@Module({
  controllers: [CatalogueController],
  providers: [CatalogueService, BarcodesService],
  exports: [CatalogueService, BarcodesService],
})
export class CatalogueModule {}
