import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthGuard, extractBearerToken } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { AccessTokenPayload } from './auth.types.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { LogoutDto } from './dto/logout.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @ApiOperation({ summary: 'Log in and start a refresh session' })
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('login')
  login(@Body() body: LoginDto) {
    return this.authService.login(body);
  }

  @ApiOperation({
    summary: 'Rotate a refresh token and issue a new access token',
  })
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('refresh')
  refresh(
    @Body() body: RefreshTokenDto,
    @Headers('authorization') authorization?: string | string[],
  ) {
    const headerValue = Array.isArray(authorization)
      ? authorization[0]
      : authorization;
    const refreshToken = body?.refreshToken ?? extractBearerToken(headerValue);
    return this.authService.refresh(refreshToken);
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke the current refresh session' })
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('logout')
  logout(
    @Request() req: { user: AccessTokenPayload },
    @Body() body?: LogoutDto,
  ) {
    return this.authService.logout(req.user, body?.refreshToken);
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'List active refresh sessions for the authenticated user',
  })
  @UseGuards(AuthGuard)
  @Get('sessions')
  listSessions(@Request() req: { user: AccessTokenPayload }) {
    return this.authService.listSessions(req.user);
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Revoke one refresh session family owned by the authenticated user',
  })
  @UseGuards(AuthGuard)
  @Delete('sessions/:familyId')
  revokeSession(
    @Request() req: { user: AccessTokenPayload },
    @Param('familyId') familyId: string,
  ) {
    return this.authService.revokeSession(req.user, familyId);
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke every active refresh session' })
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('logout-all')
  logoutAll(@Request() req: { user: AccessTokenPayload }) {
    return this.authService.logoutAll(req.user);
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Change the authenticated user password and revoke other active sessions',
  })
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('change-password')
  changePassword(
    @Request() req: { user: AccessTokenPayload },
    @Body() body: ChangePasswordDto,
  ) {
    return this.authService.changePassword(req.user, body);
  }
}
