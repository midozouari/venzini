import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { CoreModule } from './core/core.module';
import { DataModule } from './data/data.module';

@Module({
  imports: [CoreModule, DataModule, AuthModule],
})
export class AppModule {}
