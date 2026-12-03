import type { IncomingHttpHeaders } from 'node:http';
import { Controller, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { LoginRequest, LoginResponse } from '@venzini/contracts';
import { ZodResponse } from '../core/swagger/zod-response';
import { ZodBody } from '../core/validation/zod-body';
import { AuthService } from './auth.service';

/** SDD 5.6.1, 6.1.2: the session cookie and its path (the API only, never the web pages). */
export const SESSION_COOKIE = 'vz_session';
export const SESSION_COOKIE_PATH = '/api';

/** SDD 5.6.1: login is limited to 10 requests per minute per IP (429 ERR-API-02). */
export const LOGIN_RATE_LIMIT = { limit: 10, ttl: 60_000 } as const;

/** The parts of the Express request and response the login needs. */
interface LoginRequestContext {
  ip?: string | undefined;
  headers: IncomingHttpHeaders;
}
interface CookieResponse {
  cookie(name: string, value: string, options: Record<string, unknown>): void;
}

/** MOD-AUTH endpoints (SDD 5.6.3). API-02 logout and API-03 me follow in P3-T4. */
@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ login: LOGIN_RATE_LIMIT })
  @ApiOperation({
    summary: 'API-01 Log in (public, 10 per minute per IP)',
    description:
      `Checks the login and password and starts a session (FR-01, SEQ-01). The session token is set ` +
      `only in the ${SESSION_COOKIE} cookie (HttpOnly, Secure, SameSite=Strict, Path=${SESSION_COOKIE_PATH}, ` +
      `12 hours), never in the body. 401 ERR-AUTH-01 for an unknown login or a wrong password, ` +
      `ERR-AUTH-02 for a deactivated account, ERR-AUTH-03 when locked (details.retry_after_min); ` +
      `429 ERR-API-02 after 10 requests in a minute from one IP.`,
  })
  @ZodResponse(200, LoginResponse, 'Logged in; Set-Cookie carries the session')
  async login(
    @ZodBody(LoginRequest) body: LoginRequest,
    @Req() req: LoginRequestContext,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<LoginResponse> {
    const userAgent = req.headers['user-agent'];
    const result = await this.auth.login(body.login, body.password, { ip: req.ip, userAgent });
    res.cookie(SESSION_COOKIE, result.token, {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: SESSION_COOKIE_PATH,
      maxAge: result.maxAgeMs,
    });
    return LoginResponse.parse(result.body);
  }
}
