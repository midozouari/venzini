import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { PrismaModule } from './prisma/prisma.module';

/** MOD-CORE (SDD Appendix B): config and prisma now; logging, errors, health are added in later tasks. */
@Module({
  imports: [ConfigModule, PrismaModule],
  exports: [ConfigModule, PrismaModule],
})
export class CoreModule {}
