import { Global, Module } from '@nestjs/common';
import { SecurityLog } from './security-log';

/** The security log (OBS-L3), global so every module's guards and services can write to it. */
@Global()
@Module({
  providers: [SecurityLog],
  exports: [SecurityLog],
})
export class SecurityModule {}
