import { Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CreateStationRequest,
  PageQuery,
  Station,
  StationList,
  StationQuery,
  UpdateStationRequest,
} from '@venzini/contracts';
import type { z } from 'zod';
import { Roles } from '../core/security/roles.decorator';
import { CurrentUser, type SessionUser } from '../core/security/session-user';
import { ZodResponse } from '../core/swagger/zod-response';
import { IdParam } from '../core/validation/id-param';
import { ZodBody } from '../core/validation/zod-body';
import { ApiZodQuery, ZodQuery } from '../core/validation/zod-query';
import { StationService } from './station.service';

/** GET /stations: the status filter and the SDD 5.6.1 paging rule. */
const StationPageQuery = StationQuery.extend(PageQuery.shape);

/**
 * API-05 Stations (SDD 5.6.3, FR-06, UC-11): manager and admin (D-15). There is no delete: stations
 * are deactivated (SRS 8.5).
 */
@ApiTags('Admin')
@Controller('stations')
export class StationsController {
  constructor(private readonly stations: StationService) {}

  @Roles('API-05')
  @Get()
  @ApiOperation({
    summary: 'API-05 List stations (manager, admin)',
    description:
      'Stations with their tanks, by station ID, one page at a time (page from 1, page_size 1 to 200, ' +
      'default 50); status=active or inactive filters them.',
  })
  @ApiZodQuery(StationPageQuery)
  @ZodResponse(200, StationList, 'One page of stations')
  list(@ZodQuery(StationPageQuery) query: z.infer<typeof StationPageQuery>): Promise<StationList> {
    return this.stations.list(query.status, query.page, query.page_size);
  }

  @Roles('API-05')
  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'API-05 Create a station (manager, admin)',
    description:
      'A new active station with one tank per fuel type (SRS 8.1: 0 <= safety stock < capacity, ' +
      '0 <= level <= capacity, window_open < window_close). A duplicate station ID gives 400 ' +
      'ERR-VAL-03. The distance matrix and the serving warehouses (BR-17) are rebuilt; a station ' +
      'that no road reaches is saved without a serving warehouse and left out of plans (ERR-DATA-02). ' +
      'Written to the admin change log (OBS-L4).',
  })
  @ZodResponse(201, Station, 'The new station')
  create(
    @CurrentUser() actor: SessionUser,
    @ZodBody(CreateStationRequest) body: CreateStationRequest,
  ): Promise<Station> {
    return this.stations.create(actor, body);
  }

  @Roles('API-05')
  @Patch(':id')
  @ApiOperation({
    summary: 'API-05 Edit a station (manager, admin)',
    description:
      'Any subset of name, latitude, longitude, region, window_open, window_close, status and tanks. ' +
      'Listed tanks are added or updated; other tanks stay unchanged. Moving, deactivating or ' +
      'reactivating a station rebuilds the distance matrix and the serving warehouses. 404 ' +
      'ERR-API-01 for an unknown station.',
  })
  @ZodResponse(200, Station, 'The station after the change')
  update(
    @CurrentUser() actor: SessionUser,
    @IdParam('id') id: string,
    @ZodBody(UpdateStationRequest) body: UpdateStationRequest,
  ): Promise<Station> {
    return this.stations.update(actor, id, body);
  }
}
