import { Global, Module } from '@nestjs/common';
import { getConfig } from './config';

/** Injection token: `constructor(@Inject(APP_CONFIG) private readonly config: AppConfig)`. */
export const APP_CONFIG = Symbol('APP_CONFIG');

/** Provides the validated AppConfig to every module (SDD 6.4). */
@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: getConfig }],
  exports: [APP_CONFIG],
})
export class ConfigModule {}
