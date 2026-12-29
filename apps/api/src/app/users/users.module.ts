import { Module } from '@nestjs/common';
import { PinController, UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  controllers: [UsersController, PinController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
