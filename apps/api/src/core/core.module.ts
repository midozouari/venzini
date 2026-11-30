import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ConfigModule } from './config/config.module';
import { GlobalExceptionFilter } from './errors/exception.filter';
import { LoggingModule } from './logging/logging.module';
import { PrismaModule } from './prisma/prisma.module';

/**
 * MOD-CORE (SDD Appendix B): config, logging, errors and prisma; health and the purge job come later.
 * The exception filter is registered globally here, so it can use the request-scoped logger.
 */
@Module({
  imports: [ConfigModule, LoggingModule, PrismaModule],
  providers: [{ provide: APP_FILTER, useClass: GlobalExceptionFilter }],
  exports: [ConfigModule, LoggingModule, PrismaModule],
})
export class CoreModule {}
