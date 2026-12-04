import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiExtension } from '@nestjs/swagger';

/** Metadata key read by SessionGuard. */
export const IS_PUBLIC = 'venzini:public';

/** Marks the Swagger operations that need no session (the Swagger setup turns it into `security: []`). */
export const SWAGGER_PUBLIC_EXTENSION = 'x-venzini-public';

/**
 * An endpoint (or a whole controller) that needs no session (SDD 6.1.1): only API-01 login and API-P4
 * health. Everything else needs a valid session by default (SessionGuard, global).
 */
export const Public = () =>
  applyDecorators(SetMetadata(IS_PUBLIC, true), ApiExtension(SWAGGER_PUBLIC_EXTENSION, true));
