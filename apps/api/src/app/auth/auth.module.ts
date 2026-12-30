import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { ConsoleOtpSender, OTP_SENDER, type OtpSender } from './otp-sender';
import { PermissionsService } from './permissions.service';

@Global()
@Module({
  controllers: [AuthController],
  providers: [
    {
      provide: OTP_SENDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService): OtpSender => {
        const provider = config.get<string>('OTP_PROVIDER') ?? 'console';
        if (provider === 'console') {
          if (config.get('NODE_ENV') === 'production') {
            throw new Error('OTP_PROVIDER=console is not allowed in production');
          }
          return new ConsoleOtpSender();
        }
        throw new Error(`OTP_PROVIDER "${provider}" is not implemented yet (SMS via a DLT-registered sender arrives with WSO-020b)`);
      },
    },
    AuthService,
    PermissionsService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService, PermissionsService],
})
export class AuthModule {}
