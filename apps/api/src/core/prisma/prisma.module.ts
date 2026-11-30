import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/** Provides PrismaService to every module (SDD Appendix B: core/ holds prisma). */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
