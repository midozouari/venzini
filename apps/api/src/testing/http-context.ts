import type { ExecutionContext } from '@nestjs/common';

/** A minimal HTTP ExecutionContext for guard unit tests (unit tests only; not in the build). */
export function httpContext(
  req: object,
  handler: object = () => undefined,
  controller: object = class {},
): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({ header: () => undefined }),
    }),
    getHandler: () => handler,
    getClass: () => controller,
  } as unknown as ExecutionContext;
}
