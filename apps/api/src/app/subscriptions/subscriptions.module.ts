import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PAYMENT_PROVIDER, paymentProviderFrom } from './payment-provider';
import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';
import { WriteAccessInterceptor } from './write-access.interceptor';

/** Accounts: plans, the demo, the read-only gate and paid plans (ADR-012). */
@Global()
@Module({
  controllers: [SubscriptionsController],
  providers: [
    {
      provide: PAYMENT_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => paymentProviderFrom(config.get<string>('PAYMENT_PROVIDER'), config.get('NODE_ENV') === 'production'),
    },
    SubscriptionsService,
    { provide: APP_INTERCEPTOR, useClass: WriteAccessInterceptor },
  ],
  exports: [SubscriptionsService],
})
export class SubscriptionsModule {}
