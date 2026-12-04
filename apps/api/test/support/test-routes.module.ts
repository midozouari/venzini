// Test-only routes (P1-T7, P3-T5): loaded by the API tests next to AppModule, never part of the real app
// (tsconfig.build.json excludes test/; production-app.e2e-spec.ts proves they answer 404 without this module).
import { All, Body, Controller, Get, Module, Post } from '@nestjs/common';
import { LoginRequest } from '@venzini/contracts';
import { z } from 'zod';
import { RateLimit } from '../../src/core/security/rate-limit';
import { Access } from '../../src/core/security/roles.decorator';
import { ZodBody } from '../../src/core/validation/zod-body';

/** A small body with a nested list, to check field paths such as "stock[1].stock_l". */
export const TestStockBody = z.strictObject({
  name: z.string().min(1),
  stock: z.array(z.strictObject({ stock_l: z.number().int().min(0) })),
});

/** Public: these routes test the error handling and validation, not the session. */
@Access('public')
@Controller('test-only')
class TestRoutesController {
  /** Throws an unexpected error whose text must never reach the client. */
  @Get('crash')
  crash(): never {
    throw new Error('test-only crash: internal detail /srv/secret/path');
  }

  @Post('login-shape')
  loginShape(@ZodBody(LoginRequest) body: z.infer<typeof LoginRequest>) {
    return { ok: true, login: body.login };
  }

  @Post('stock')
  stock(@ZodBody(TestStockBody) body: z.infer<typeof TestStockBody>) {
    return { ok: true, items: body.stock.length };
  }

  /** Any method, public: for the CSRF decision table and the body-size limit. */
  @All('echo')
  echo(@Body() body: unknown) {
    return { ok: true, bytes: JSON.stringify(body ?? {}).length };
  }
}

/** The guards: access set per route, so one route can have none at all. */
@Controller('test-only/guards')
class TestGuardRoutesController {
  /** Like a real admin endpoint (P3-T6): admins only. */
  @Access(['admin'])
  @Get('admin')
  admin() {
    return { ok: true };
  }

  /** No access marker at all: refused to every role (default deny). */
  @Get('unmarked')
  unmarked() {
    return { ok: true };
  }

  /** Like plan generation (Phase 6): the `plan` rate limit, 6 per minute per user. */
  @Access(['manager', 'dispatcher', 'admin'])
  @RateLimit('plan')
  @Get('plan')
  plan() {
    return { ok: true };
  }
}

@Module({ controllers: [TestRoutesController, TestGuardRoutesController] })
export class TestRoutesModule {}
