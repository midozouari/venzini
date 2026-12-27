import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { EditModule } from '../edit/edit.module';
import { ResourcesModule } from '../resources/resources.module';
import { RoutingModule } from '../routing/routing.module';
import { DecisionLogRepository } from './decision-log.repository';
import { DecisionService } from './decision.service';
import { DecisionsController } from './decisions.controller';
import { HistoryController } from './history.controller';
import { HistoryService } from './history.service';

/** MOD-DEC (SDD 5.2, SEQ-05, SEQ-06; ADR-08): the manager's decisions and the append-only decision log. */
@Module({
  imports: [DataModule, EditModule, ResourcesModule, RoutingModule],
  controllers: [DecisionsController, HistoryController],
  providers: [DecisionLogRepository, DecisionService, HistoryService],
})
export class DecisionModule {}
