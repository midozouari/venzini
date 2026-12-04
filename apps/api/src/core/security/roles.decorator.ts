import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiExtension } from '@nestjs/swagger';
import {
  type Access as EndpointAccess,
  ENDPOINT_ACCESS,
  type EndpointId,
} from '@venzini/contracts';

/** Metadata key: who may call a route ('public' or a list of roles). Read by SessionGuard and RolesGuard. */
export const ACCESS = 'venzini:access';

/** Metadata key: the endpoint ID of a production route (SDD 5.6), checked by the route scan test. */
export const ENDPOINT_ID = 'venzini:endpoint';

/** Marks the Swagger operations that need no session (the Swagger setup turns it into `security: []`). */
export const SWAGGER_PUBLIC_EXTENSION = 'x-venzini-public';

/**
 * Who may call a route, given directly. Production routes use @Roles(endpoint) instead; this lower-level
 * form is for the test-only routes, which have no endpoint ID.
 */
export const Access = (access: EndpointAccess) =>
  applyDecorators(
    SetMetadata(ACCESS, access),
    ...(access === 'public' ? [ApiExtension(SWAGGER_PUBLIC_EXTENSION, true)] : []),
  );

/**
 * SDD 5.6.1, 6.1.1: `@Roles('API-xx')` gives a route its endpoint ID; the roles come from ENDPOINT_ACCESS in
 * packages/contracts (the same matrix as GET /me and the web app). 'public' routes (API-01, API-P4) need no
 * session. A route without this marker is refused to every role (default deny, RolesGuard).
 */
export const Roles = (endpoint: EndpointId) =>
  applyDecorators(SetMetadata(ENDPOINT_ID, endpoint), Access(ENDPOINT_ACCESS[endpoint]));
