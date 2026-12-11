import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

export function extractBearerToken(authorization?: string): string | undefined {
  const [type, token] = authorization?.split(' ') ?? [];
  return type === 'Bearer' ? token : undefined;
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

    try {
      const payload = await this.jwtService.verifyAsync<{ type?: string }>(
        token,
        { secret: process.env.JWT_ACCESS_SECRET },
      );
      if (payload.type === 'refresh') {
        throw new UnauthorizedException('Invalid or expired token!');
      }
      request['user'] = payload;
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException('Invalid or expired token!');
    }

    return true;
  }
}
