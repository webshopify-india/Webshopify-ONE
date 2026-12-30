import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'wso:public';

/** Marks a route that needs no sign-in (health, OTP, device registration). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
