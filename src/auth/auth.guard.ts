import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AccessTokenPayload } from './auth.types.js';

export function extractBearerToken(authorization?: string): string | undefined {
  const [type, token] = authorization?.split(' ') ?? [];
  return type === 'Bearer' ? token : undefined;
}

async function authenticateAccessToken(
  jwtService: JwtService,
  token: string,
): Promise<AccessTokenPayload> {
  try {
    const payload = await jwtService.verifyAsync<AccessTokenPayload>(token, {
      secret: process.env.JWT_ACCESS_SECRET,
    });
    if (payload.type === 'refresh') {
      throw new UnauthorizedException('Invalid or expired token!');
    }
    return payload;
  } catch (error) {
    if (error instanceof UnauthorizedException) {
      throw error;
    }
    throw new UnauthorizedException('Invalid or expired token!');
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private jwtService: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = extractBearerToken(request.headers?.authorization);
    if (!token) {
      throw new UnauthorizedException('You must be logged in to do this!');
    }

    request['user'] = await authenticateAccessToken(this.jwtService, token);
    return true;
  }
}

@Injectable()
export class OptionalAuthGuard implements CanActivate {
  constructor(private jwtService: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = extractBearerToken(request.headers?.authorization);
    if (!token) {
      return true;
    }

    try {
      request['user'] = await authenticateAccessToken(this.jwtService, token);
    } catch {
      // Invalid credentials stay anonymous so public reads keep working.
      // Draft visibility is decided later from req.user, which stays unset.
    }
    return true;
  }
}
