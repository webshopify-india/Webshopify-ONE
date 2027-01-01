import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { MayController } from './may.controller';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { OTP_SENDER, otpSenderFor, type OtpSender } from './otp-sender';
import { PermissionsService } from './permissions.service';

@Global()
@Module({
  controllers: [AuthController, MayController],
  providers: [
    {
      provide: OTP_SENDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService): OtpSender => otpSenderFor(config.get<string>('OTP_PROVIDER'), config.get<string>('NODE_ENV')),
    },
    AuthService,
    PermissionsService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService, PermissionsService],
})
export class AuthModule {}
