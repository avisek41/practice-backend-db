import {
  Body,
  Controller,
  Get,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard.js';
import { AccessTokenPayload } from '../auth/auth.types.js';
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
    summary: 'List users and their published posts. Drafts are omitted.',
  })
  @Get()
  findAll() {
    return this.userService.findAll();
  }

  @Post()
  create(@Body() body: CreateUserDto) {
    return this.userService.create(body);
  }
}
