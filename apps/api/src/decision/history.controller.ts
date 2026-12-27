import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { DecisionEntry, DecisionList, DecisionQuery } from '@venzini/contracts';
import { Roles } from '../core/security/roles.decorator';
import { ZodResponse } from '../core/swagger/zod-response';
import { IdParam } from '../core/validation/id-param';
import { ApiZodQuery, ZodQuery } from '../core/validation/zod-query';
import type { z } from 'zod';
import { HistoryService } from './history.service';

/** API-17 and API-18 Decision history (SDD 5.6.5, FR-73, UC-08): the three roles read it, nobody changes it (NFR-14). */
@ApiTags('Decisions')
@Controller('decisions')
export class HistoryController {
  constructor(private readonly history: HistoryService) {}

  @Roles('API-17')
  @Get()
  @ApiOperation({
    summary: 'API-17 List the decisions, newest first (all roles)',
    description:
      'Filters, all optional and combined with "and": `from` and `to` (Tunis days, both included), `type` ' +
      '(`modified` and `not_dispatched` are the labels of the same name; `approved` holds the modified ones too), ' +
      '`station` and `user` (IDs), `q` (part of a station ID, or of the name of a station or manager, today or at ' +
      'the decision; any case). Paged: page 1 and page_size 50 by default, page_size up to 200. The name of the ' +
      'manager is the one at the moment of the decision. An unknown station or user gives an empty list. 400 ' +
      'ERR-VAL-02 naming the field when `to` is before `from`, for a day that is not real, an unknown type, a bad ' +
      'page or a character that is not allowed.',
  })
  @ApiZodQuery(DecisionQuery)
  @ZodResponse(200, DecisionList, 'One page of the history')
  async list(@ZodQuery(DecisionQuery) query: z.infer<typeof DecisionQuery>): Promise<DecisionList> {
    return DecisionList.parse(await this.history.list(query));
  }

  @Roles('API-18')
  @Get(':id')
  @ApiOperation({
    summary: 'API-18 Read one decision in full (all roles)',
    description:
      'The recommendation and the final version as frozen copies, with the names of that moment, the edits, the ' +
      'risks shown, the costs, the note and the versions of the inputs. The entries of the sample history have ' +
      'shorter copies. An entry never changes: there is no PUT, PATCH or DELETE. 404 ERR-API-01 for an unknown entry.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID of the log entry',
    example: '5c1d7a52-3f0e-4c55-9d0b-0d6c2f1f7a10',
  })
  @ZodResponse(200, DecisionEntry, 'The full entry')
  async get(@IdParam('id') id: string): Promise<DecisionEntry> {
    return this.history.get(id);
  }
}
