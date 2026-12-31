import { Module } from '@nestjs/common';
import { OrganisationsController } from './organisations.controller';
import { OrganisationsService } from './organisations.service';
import { TurnoverService } from './turnover.service';

@Module({ controllers: [OrganisationsController], providers: [OrganisationsService, TurnoverService] })
export class OrganisationsModule {}
