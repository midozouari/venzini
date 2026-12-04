import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { CsrfGuard } from '../core/security/csrf.guard';
import { THROTTLERS } from '../core/security/rate-limit';
import { RateLimitGuard } from '../core/security/rate-limit.guard';
import { RolesGuard } from '../core/security/roles.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginAlerts } from './login-alerts';
import { LoginAttemptRepository } from './login-attempt.repository';
import { MeController } from './me.controller';
import { PasswordHasher } from './password-hasher';
import { SessionGuard } from './session.guard';
import { SessionRepository } from './session.repository';
import { SessionService } from './session.service';

/**
 * MOD-AUTH (SDD 5.2, Appendix B): passwords, lockout and the credential check (P3-T2); login and the
 * session (P3-T3); logout and me (P3-T4); the guards, security log events and alerts (P3-T5).
 *
 * The four global guards run in this order on every route of every module (SDD 5.6.1, 6.1):
 * 1. CsrfGuard: X-Requested-With on POST, PUT, PATCH and DELETE (403 ERR-AUTH-06);
 * 2. SessionGuard: a valid session unless the route is public (401 ERR-AUTH-05);
 * 3. RateLimitGuard: per user once logged in, otherwise per IP (429 ERR-API-02);
 * 4. RolesGuard: the role must be in the route's @Roles access, default deny (403 ERR-AUTH-04).
 * They are registered here, in one module, because Nest runs global guards in registration order.
 *
 * The rate-limit counts are in memory, which is right for the one API instance of v1; running several
 * instances would need a shared store (for example Redis), see docs/security-checklist.md.
 */
@Module({
  imports: [ThrottlerModule.forRoot({ throttlers: THROTTLERS })],
  controllers: [AuthController, MeController],
  providers: [
    AuthService,
    LoginAlerts,
    LoginAttemptRepository,
    PasswordHasher,
    SessionRepository,
    SessionService,
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [AuthService, PasswordHasher, SessionRepository],
})
export class AuthModule {}
