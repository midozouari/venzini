import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Reference } from '@venzini/contracts';
import { Roles } from '../core/security/roles.decorator';
import { ZodResponse } from '../core/swagger/zod-response';
import { ReferenceDataRepository } from './reference-data.repository';

/**
 * API-P1 Reference (SDD 5.6.3): fuel types, warehouses (ID, name, position) and regions for the
 * frontend's selectors and legends, for every role. Read-only; the browser keeps it for 10 minutes.
 */
@ApiTags('Reference')
@Controller('reference')
export class ReferenceController {
  constructor(private readonly reference: ReferenceDataRepository) {}

  @Roles('API-P1')
  @Get()
  @ApiOperation({
    summary: 'API-P1 Reference lists (all roles)',
    description:
      'Fuel types by display order, active warehouses by ID (ID, name, latitude, longitude) and the ' +
      'regions of all stations, active or not, A to Z.',
  })
  @ZodResponse(200, Reference, 'The reference lists')
  async get(): Promise<Reference> {
    // Parsed with the contract, so only its fields ever leave the API.
    return Reference.parse(await this.reference.reference());
  }
}
