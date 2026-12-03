import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module';
import { DataModule } from './data/data.module';

@Module({
  imports: [CoreModule, DataModule],
})
export class AppModule {}
