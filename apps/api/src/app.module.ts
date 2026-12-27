import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { CoreModule } from './core/core.module';
import { DataModule } from './data/data.module';
import { DecisionModule } from './decision/decision.module';
import { EditModule } from './edit/edit.module';
import { ForecastModule } from './forecast/forecast.module';
import { ResourcesModule } from './resources/resources.module';
import { RiskModule } from './risk/risk.module';
import { RoutingModule } from './routing/routing.module';

@Module({
  imports: [
    CoreModule,
    DataModule,
    AuthModule,
    AdminModule,
    ResourcesModule,
    ForecastModule,
    RiskModule,
    RoutingModule,
    EditModule,
    DecisionModule,
  ],
})
export class AppModule {}
