import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { CoreModule } from './core/core.module';
import { DataModule } from './data/data.module';
import { ResourcesModule } from './resources/resources.module';

@Module({
  imports: [CoreModule, DataModule, AuthModule, AdminModule, ResourcesModule],
})
export class AppModule {}
