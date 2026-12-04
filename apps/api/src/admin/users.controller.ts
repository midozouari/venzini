import { Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CreateUserRequest,
  PageQuery,
  UpdateUserRequest,
  User,
  UserList,
} from '@venzini/contracts';
import type { z } from 'zod';
import { Roles } from '../core/security/roles.decorator';
import { CurrentUser, type SessionUser } from '../core/security/session-user';
import { ZodResponse } from '../core/swagger/zod-response';
import { ZodBody } from '../core/validation/zod-body';
import { ApiZodQuery, ZodQuery } from '../core/validation/zod-query';
import { UserService } from './user.service';

/** API-04 Users (SDD 5.6.3, FR-05, UC-09): admin only. There is no delete: accounts are deactivated. */
@ApiTags('Admin')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UserService) {}

  @Roles('API-04')
  @Get()
  @ApiOperation({
    summary: 'API-04 List users (admin)',
    description:
      'Every account, by full name, one page at a time (page from 1, page_size 1 to 200, default 50). ' +
      'The password hash is never returned.',
  })
  @ApiZodQuery(PageQuery)
  @ZodResponse(200, UserList, 'One page of accounts')
  list(@ZodQuery(PageQuery) query: z.infer<typeof PageQuery>): Promise<UserList> {
    return this.users.list(query.page, query.page_size);
  }

  @Roles('API-04')
  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'API-04 Create a user (admin)',
    description:
      'A new active account: full_name 1-80, login 3-40 and unique ignoring case (400 ERR-VAL-03), ' +
      'password 10-200 (stored as an Argon2id hash, never returned or logged), role manager, ' +
      'dispatcher or admin. Written to the admin change log (OBS-L4).',
  })
  @ZodResponse(201, User, 'The new account')
  create(
    @CurrentUser() actor: SessionUser,
    @ZodBody(CreateUserRequest) body: CreateUserRequest,
  ): Promise<User> {
    return this.users.create(actor, body);
  }

  @Roles('API-04')
  @Patch(':id')
  @ApiOperation({
    summary: 'API-04 Edit a user (admin)',
    description:
      'Any subset of full_name, role, status and password. Deactivation, a role change and a password ' +
      "reset end all of the user's sessions at once (the new role applies at the next login). " +
      '400 ERR-VAL-07 when an admin deactivates their own account or when no active admin would ' +
      'remain; 404 ERR-API-01 for an unknown user.',
  })
  @ZodResponse(200, User, 'The account after the change')
  update(
    @CurrentUser() actor: SessionUser,
    @Param('id') id: string,
    @ZodBody(UpdateUserRequest) body: UpdateUserRequest,
  ): Promise<User> {
    return this.users.update(actor, id, body);
  }
}
