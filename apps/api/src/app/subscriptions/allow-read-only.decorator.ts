import { SetMetadata } from '@nestjs/common';

export const ALLOW_WHEN_READ_ONLY = 'allowWhenReadOnly';

/**
 * Marks a route that changes something yet must keep working when the account
 * is read-only (ADR-012): signing in and out, a person's own profile, and the
 * routes that end the read-only state.
 */
export const AllowWhenReadOnly = () => SetMetadata(ALLOW_WHEN_READ_ONLY, true);
