import { Controller, Get, HttpCode, Param, Put } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import {
  DayQuery,
  Resources,
  SaveResourcesRequest,
  SaveResourcesResponse,
} from '@venzini/contracts';
import type { z } from 'zod';
import { Roles } from '../core/security/roles.decorator';
import { CurrentUser, type SessionUser } from '../core/security/session-user';
import { ZodResponse } from '../core/swagger/zod-response';
import { ZodBody, ZodValidationPipe } from '../core/validation/zod-body';
import { ResourceService } from './resource.service';

/**
 * API-06 and API-07 Resources (SDD 5.6.3, FR-07 to FR-13, UC-02): the day's tankers, drivers and
 * warehouse stock. Dispatcher and manager read (the manager never changes them, D-05); the admin has no
 * access (FR-04).
 */
@ApiTags('Resources')
@Controller('resources')
export class ResourcesController {
  constructor(private readonly resources: ResourceService) {}

  @Roles('API-06')
  @Get(':day')
  @ApiOperation({
    summary: 'API-06 Read the resources of a delivery day (dispatcher, manager)',
    description:
      "The day's latest resource version (FR-12): tankers with their capacity, compartments, home " +
      'warehouse, availability and any open trip of an earlier day (WARN-RES-01); drivers; stock per ' +
      'warehouse and fuel type; locked once the day is decided (BR-30); last update by and at (FR-13). ' +
      '400 ERR-VAL-02 for a day that is not a real YYYY-MM-DD date; 404 ERR-API-01 when no resources ' +
      'were saved for the day.',
  })
  @ApiParam({ name: 'day', description: 'Delivery day, YYYY-MM-DD', example: '2026-11-03' })
  @ZodResponse(200, Resources, "The day's resources")
  async get(
    @Param(new ZodValidationPipe(DayQuery)) params: z.infer<typeof DayQuery>,
  ): Promise<Resources> {
    // Parsed with the contract, so only its fields ever leave the API.
    return Resources.parse(await this.resources.get(params.day));
  }

  @Roles('API-07')
  @Put(':day')
  @HttpCode(200)
  @ApiOperation({
    summary: 'API-07 Save the resources of a delivery day (dispatcher)',
    description:
      'Tankers, drivers and stock rows to change; rows left out keep the latest values (on the first ' +
      'save of a day: unavailable, 0 L). Every ID must exist and be active, appear once, and at least ' +
      'one value must change (400 ERR-VAL-02 naming the field, e.g. stock[2].stock_l). A full new ' +
      'version (latest + 1) is written in one transaction (NFR-26), under the per-day lock; 409 ' +
      'ERR-VAL-04 once the day is decided (BR-30). WARN-RES-01 for an available tanker ' +
      'with a departed trip of an earlier day; it never blocks the save (FR-07).',
  })
  @ApiParam({ name: 'day', description: 'Delivery day, YYYY-MM-DD', example: '2026-11-03' })
  @ZodResponse(200, SaveResourcesResponse, 'The new version and any warnings')
  async save(
    @CurrentUser() actor: SessionUser,
    @Param(new ZodValidationPipe(DayQuery)) params: z.infer<typeof DayQuery>,
    @ZodBody(SaveResourcesRequest, {
      change: {
        summary: 'A tanker unavailable, a driver available, a stock figure',
        value: {
          tankers: [{ tanker_id: 'T-04', available: false }],
          drivers: [{ driver_id: 'D-05', available: true }],
          stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 41000 }],
        },
      },
    })
    body: SaveResourcesRequest,
  ): Promise<SaveResourcesResponse> {
    return SaveResourcesResponse.parse(await this.resources.save(params.day, body, actor));
  }
}
