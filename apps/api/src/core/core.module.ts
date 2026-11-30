import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';

/** MOD-CORE (SDD Appendix B): config now; prisma, logging, errors, health are added in later tasks. */
@Module({
  imports: [ConfigModule],
  exports: [ConfigModule],
})
export class CoreModule {}
