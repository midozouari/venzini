import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DataModule } from '../data/data.module';
import { AdminChangeLog } from './admin-change-log';
import { StationRepository } from './station.repository';
import { StationService } from './station.service';
import { StationsController } from './stations.controller';
import { UserRepository } from './user.repository';
import { UserService } from './user.service';
import { UsersController } from './users.controller';

/**
 * MOD-ADMIN (SDD 5.2, Appendix B): API-04 users (P3-T6) and API-05 stations (P3-T7). Passwords are
 * hashed and sessions revoked through AUTH (PasswordHasher, SessionRepository); station changes rebuild
 * the distance matrix through DATA (DistanceMatrixService).
 */
@Module({
  imports: [AuthModule, DataModule],
  controllers: [UsersController, StationsController],
  providers: [AdminChangeLog, UserRepository, UserService, StationRepository, StationService],
})
export class AdminModule {}
