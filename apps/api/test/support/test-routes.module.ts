// Test-only routes (P1-T7): loaded by the API tests next to AppModule, never part of the real app.
import { Controller, Get, Module, Post } from '@nestjs/common';
import { LoginRequest } from '@venzini/contracts';
import { z } from 'zod';
import { Public } from '../../src/core/security/public.decorator';
import { ZodBody } from '../../src/core/validation/zod-body';

/** A small body with a nested list, to check field paths such as "stock[1].stock_l". */
export const TestStockBody = z.strictObject({
  name: z.string().min(1),
  stock: z.array(z.strictObject({ stock_l: z.number().int().min(0) })),
});

/** Public: these routes test the error handling and validation, not the session. */
@Public()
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
}

@Module({ controllers: [TestRoutesController] })
export class TestRoutesModule {}
