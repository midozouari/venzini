import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ClockModule } from './clock/clock.module';
import { ConfigModule } from './config/config.module';
import { GlobalExceptionFilter } from './errors/exception.filter';
import { HealthController } from './health/health.controller';
import { LoggingModule } from './logging/logging.module';
import { PrismaModule } from './prisma/prisma.module';
import { SecurityModule } from './security/security.module';

/**
 * MOD-CORE (SDD Appendix B): config, clock, logging, the security log (OBS-L3), errors, prisma and the
 * health check (API-P4); the purge job comes later.
 * The exception filter is registered globally here, so it can use the request-scoped logger.
 */
@Module({
  imports: [ConfigModule, ClockModule, LoggingModule, PrismaModule, SecurityModule],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: GlobalExceptionFilter }],
  exports: [ConfigModule, ClockModule, LoggingModule, PrismaModule, SecurityModule],
})
export class CoreModule {}
