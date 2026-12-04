import type { IncomingHttpHeaders } from 'node:http';
import { Controller, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { LoginRequest, LoginResponse } from '@venzini/contracts';
import { Public } from '../core/security/public.decorator';
import { SESSION_COOKIE, SESSION_COOKIE_FLAGS } from '../core/security/session-cookie';
import { CurrentUser, type SessionUser } from '../core/security/session-user';
import { ZodResponse } from '../core/swagger/zod-response';
import { ZodBody } from '../core/validation/zod-body';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';

/** SDD 5.6.1: login is limited to 10 requests per minute per IP (429 ERR-API-02). */
export const LOGIN_RATE_LIMIT = { limit: 10, ttl: 60_000 } as const;

/** The parts of the Express request and response the login needs. */
interface LoginRequestContext {
  ip?: string | undefined;
  headers: IncomingHttpHeaders;
}
interface CookieResponse {
  cookie(name: string, value: string, options: Record<string, unknown>): void;
  clearCookie(name: string, options: Record<string, unknown>): void;
}

/** MOD-AUTH endpoints (SDD 5.6.3): API-01 login and API-02 logout. API-03 is MeController. */
@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ login: LOGIN_RATE_LIMIT })
  @ApiOperation({
    summary: 'API-01 Log in (public, 10 per minute per IP)',
    description:
      `Checks the login and password and starts a session (FR-01, SEQ-01). The session token is set ` +
      `only in the ${SESSION_COOKIE} cookie (HttpOnly, Secure, SameSite=Strict, Path=${SESSION_COOKIE_FLAGS.path}, ` +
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
    res.cookie(SESSION_COOKIE, result.token, { ...SESSION_COOKIE_FLAGS, maxAge: result.maxAgeMs });
    return LoginResponse.parse(result.body);
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({
    summary: 'API-02 Log out (all roles)',
    description:
      `Revokes the session row and clears the ${SESSION_COOKIE} cookie (same flags), so the token ` +
      `stops working at once (NFR-22). 401 ERR-AUTH-05 without a valid session.`,
  })
  @ApiResponse({ status: 204, description: 'Logged out; Set-Cookie clears the session cookie' })
  async logout(
    @CurrentUser() user: SessionUser,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<void> {
    await this.sessions.end(user.sessionId);
    res.clearCookie(SESSION_COOKIE, { ...SESSION_COOKIE_FLAGS });
  }
}
