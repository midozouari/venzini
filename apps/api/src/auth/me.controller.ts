import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { MeResponse, ROLE_CAN, ROLE_PAGES } from '@venzini/contracts';
import { Roles } from '../core/security/roles.decorator';
import { CurrentUser, type SessionUser } from '../core/security/session-user';
import { ZodResponse } from '../core/swagger/zod-response';

/** API-03 (SDD 5.6.3, 6.1.1): who is logged in, and the pages and controls of their role. */
@ApiTags('Auth')
@Controller('me')
export class MeController {
  @Roles('API-03')
  @Get()
  @ApiOperation({
    summary: 'API-03 Current user (all roles)',
    description:
      'The user, the menu pages and the controls of their role, from the same permission matrix as ' +
      'the web app (packages/contracts rbac.ts). Hiding in the UI is not a security control: the ' +
      'server still checks every request.',
  })
  @ZodResponse(200, MeResponse, 'The current user')
  me(@CurrentUser() user: SessionUser): MeResponse {
    return MeResponse.parse({
      user: { id: user.id, full_name: user.fullName, role: user.role },
      pages: ROLE_PAGES[user.role],
      can: ROLE_CAN[user.role],
    });
  }
}
