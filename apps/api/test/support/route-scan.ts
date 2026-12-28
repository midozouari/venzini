// The route scan (P3-T5, extended in P3-T9): every route handler of every controller of a built app, with
// its HTTP method, full path, endpoint ID, access and documented response. Used by the route scan
// (production-app.e2e-spec.ts) and the TC-SEC-01 matrix (security-matrix.e2e-spec.ts), so a route added
// anywhere is found by both.
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { API_BASE_PATH } from '@venzini/contracts';
import type { z } from 'zod';
import { ACCESS, ENDPOINT_ID } from '../../src/core/security/roles.decorator';
import { ZOD_RESPONSE, type ZodResponseMeta } from '../../src/core/swagger/zod-response';
import { ZodValidationPipe } from '../../src/core/validation/zod-body';

export interface ScannedRoute {
  /** `Controller.handler`, the key of the matrix's case table. */
  route: string;
  /** Upper-case HTTP method (GET, POST, ...), or ALL. */
  method: string;
  /** Full path with the global prefix, Nest style (`/api/v1/users/:id`). */
  path: string;
  endpoint: unknown;
  access: unknown;
  response: ZodResponseMeta | undefined;
  /** The schemas that check its body, query or path. */
  requests: z.ZodType[];
}

/** The schema of every validation pipe on the handler's parameters. */
function requestSchemas(controller: object, handler: string): z.ZodType[] {
  const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, handler) ?? {}) as Record<
    string,
    { pipes?: unknown[] }
  >;
  return Object.values(args).flatMap(({ pipes = [] }) =>
    pipes.flatMap((p) => (p instanceof ZodValidationPipe ? [p.schema as z.ZodType] : [])),
  );
}

/** `/api/v1` + controller path + handler path, without double or trailing slashes. */
function joinPath(...parts: unknown[]): string {
  const joined = parts
    .map((p) => String(p ?? ''))
    .join('/')
    .replace(/\/+/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
}

export function scanRoutes(app: NestExpressApplication): ScannedRoute[] {
  const scanner = new MetadataScanner();
  const routes: ScannedRoute[] = [];
  for (const module of app.get(ModulesContainer).values()) {
    for (const { metatype, instance } of module.controllers.values()) {
      if (!metatype || !instance) continue;
      const prototype = Object.getPrototypeOf(instance) as Record<string, object>;
      for (const name of scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name]!;
        const handlerPath: unknown = Reflect.getMetadata(PATH_METADATA, handler);
        if (handlerPath === undefined) continue;
        const read = (key: string): unknown =>
          Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, metatype);
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod;
        routes.push({
          route: `${metatype.name}.${name}`,
          method: RequestMethod[method],
          path: joinPath(API_BASE_PATH, Reflect.getMetadata(PATH_METADATA, metatype), handlerPath),
          endpoint: read(ENDPOINT_ID),
          access: read(ACCESS),
          response: Reflect.getMetadata(ZOD_RESPONSE, handler) as ZodResponseMeta | undefined,
          requests: requestSchemas(metatype, name),
        });
      }
    }
  }
  return routes;
}
