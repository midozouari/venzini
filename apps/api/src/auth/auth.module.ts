import { Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginAttemptRepository } from './login-attempt.repository';
import { PasswordHasher } from './password-hasher';

/**
 * MOD-AUTH (SDD 5.2, Appendix B): passwords, lockout and the credential check (P3-T2); sessions, guards
 * and the login, logout and me endpoints follow in P3-T3 to P3-T5.
 */
@Module({
  providers: [AuthService, LoginAttemptRepository, PasswordHasher],
  exports: [AuthService, PasswordHasher],
})
export class AuthModule {}
