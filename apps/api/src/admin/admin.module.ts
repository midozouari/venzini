import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminChangeLog } from './admin-change-log';
import { UserRepository } from './user.repository';
import { UserService } from './user.service';
import { UsersController } from './users.controller';

/**
 * MOD-ADMIN (SDD 5.2, Appendix B): API-04 users (P3-T6). Passwords are hashed and sessions revoked
 * through AUTH (PasswordHasher, SessionRepository). API-05 stations comes in its own phase.
 */
@Module({
  imports: [AuthModule],
  controllers: [UsersController],
  providers: [AdminChangeLog, UserRepository, UserService],
})
export class AdminModule {}
