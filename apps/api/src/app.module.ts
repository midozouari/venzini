import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { CoreModule } from './core/core.module';
import { DataModule } from './data/data.module';

@Module({
  imports: [CoreModule, DataModule, AuthModule, AdminModule],
})
export class AppModule {}
