import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { DayQuery, Resources } from '@venzini/contracts';
import type { z } from 'zod';
import { Roles } from '../core/security/roles.decorator';
import { ZodResponse } from '../core/swagger/zod-response';
import { ZodValidationPipe } from '../core/validation/zod-body';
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
}
