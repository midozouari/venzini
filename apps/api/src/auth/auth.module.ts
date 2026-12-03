import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthController, LOGIN_RATE_LIMIT } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginAttemptRepository } from './login-attempt.repository';
import { PasswordHasher } from './password-hasher';
import { SessionRepository } from './session.repository';
import { SessionService } from './session.service';

/**
 * MOD-AUTH (SDD 5.2, Appendix B): passwords, lockout and the credential check (P3-T2); login and the
 * session (P3-T3). The guards and the logout and me endpoints follow in P3-T4 and P3-T5.
 *
 * Rate limit (SDD 5.6.1): the throttler counts in memory, which is right for the one API instance of v1;
 * running several instances would need a shared store (for example Redis), see docs/security-checklist.md.
 */
@Module({
  imports: [ThrottlerModule.forRoot({ throttlers: [{ name: 'login', ...LOGIN_RATE_LIMIT }] })],
  controllers: [AuthController],
  providers: [
    AuthService,
    LoginAttemptRepository,
    PasswordHasher,
    SessionRepository,
    SessionService,
  ],
  exports: [AuthService, PasswordHasher],
})
export class AuthModule {}
