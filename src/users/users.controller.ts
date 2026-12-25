import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthGuard } from '../auth/auth.guard.js';
import { AccessTokenPayload } from '../auth/auth.types.js';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { UsersService } from './users.service.js';

@Controller('users')
export class UsersController {
  constructor(private readonly userService: UsersService) {}

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Return the authenticated user profile without the password hash',
  })
  @UseGuards(AuthGuard)
  @Get('me')
  me(@Request() req: { user: AccessTokenPayload }) {
    return this.userService.findMe(req.user.sub);
  }

  @ApiOperation({
    summary:
      'List users and their published posts with pagination. Drafts are omitted.',
  })
  @Get()
  findAll(@Query() query: PaginationQueryDto) {
    return this.userService.findAll(query);
  }

  @ApiOperation({ summary: 'Create an account and start a refresh session' })
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post()
  create(@Body() body: CreateUserDto) {
    return this.userService.create(body);
  }
}
