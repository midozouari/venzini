import { Module } from '@nestjs/common';
import { CostModule } from '../cost/cost.module';
import { DataModule } from '../data/data.module';
import { RoutingModule } from '../routing/routing.module';
import { EditRepository } from './edit.repository';
import { EditService } from './edit.service';
import { EditsController } from './edits.controller';

/** MOD-EDIT (SDD 5.9.6, 5.9.7; ALG-06, ALG-07): the edits of a plan, their risks and the quantity limits. */
@Module({
  imports: [CostModule, DataModule, RoutingModule],
  controllers: [EditsController],
  providers: [EditRepository, EditService],
  exports: [EditRepository],
})
export class EditModule {}
