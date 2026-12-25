import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID, timingSafeEqual } from 'crypto';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { AccessTokenPayload, RefreshTokenPayload } from './auth.types.js';

const ACCESS_TOKEN_TTL = '15m';
const REFRESH_TOKEN_TTL = '7d';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async login(data: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: data.email },
    });
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const passwordMatches = await bcrypt.compare(data.password, user.password);
    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid email or password');
    }

    return this.issueTokenPair(user);
  }

  /**
   * Issues an access token and a refresh token, and stores only the
   * refresh token's hash. `sid` on the access token is the session family
   * so logout can revoke that session without a body. Rotation keeps the
   * same family id.
   */
  async issueTokenPair(user: { id: number; email: string }) {
    const familyId = randomUUID();
    const jti = randomUUID();
    const refreshToken = await this.signRefreshToken({
      userId: user.id,
      email: user.email,
      jti,
      familyId,
    });
    const expiresAt = this.expiryFromToken(refreshToken);

    await this.prisma.refreshToken.create({
      data: {
        id: jti,
        userId: user.id,
        tokenHash: this.hashToken(refreshToken),
        expiresAt,
        familyId,
      },
    });

    const accessToken = await this.signAccessToken({
      userId: user.id,
      email: user.email,
      sessionId: familyId,
    });

    return { accessToken, refreshToken };
  }

  async refresh(refreshToken?: string) {
    if (!refreshToken) {
      this.unauthorized();
    }

    const payload = await this.verifyRefreshJwt(refreshToken);
    const record = await this.prisma.refreshToken.findUnique({
      where: { id: payload.jti },
    });
    if (!record) {
      this.unauthorized();
    }

    const presentedHash = this.hashToken(refreshToken);
    if (!this.hashesMatch(record.tokenHash, presentedHash)) {
      this.unauthorized();
    }

    const userId = this.requireUserId(payload.sub);
    if (record.userId !== userId) {
      this.unauthorized();
    }

    // A still-signed token that was already rotated or revoked is reuse.
    // Kill the whole family so a stolen predecessor cannot keep the session alive.
    if (record.revokedAt !== null || record.replacedByTokenId !== null) {
      await this.revokeFamily(record.familyId, record.userId);
      this.unauthorized();
    }

    if (record.expiresAt.getTime() <= Date.now()) {
      this.unauthorized();
    }

    return this.rotate(record, payload.email);
  }

  async logout(user: AccessTokenPayload, refreshToken?: string) {
    const userId = this.requireUserId(user.sub);

    if (refreshToken) {
      await this.revokePresentedRefreshToken(userId, refreshToken);
      return { message: 'Logged out' };
    }

    if (user.sid) {
      await this.revokeFamily(user.sid, userId);
      return { message: 'Logged out' };
    }

    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { message: 'Logged out' };
  }

  async listSessions(user: AccessTokenPayload) {
    const userId = this.requireUserId(user.sub);
    const sessions = await this.prisma.refreshToken.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        familyId: true,
        createdAt: true,
        expiresAt: true,
      },
    });

    return sessions.map((session) => ({
      id: session.id,
      familyId: session.familyId,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      isCurrent: Boolean(user.sid && session.familyId === user.sid),
    }));
  }

  async logoutAll(user: AccessTokenPayload) {
    const userId = this.requireUserId(user.sub);
    const result = await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return {
      message: 'Logged out from all sessions',
      revokedSessions: result.count,
    };
  }

  async changePassword(user: AccessTokenPayload, data: ChangePasswordDto) {
    if (data.newPassword !== data.confirmNewPassword) {
      throw new BadRequestException('Passwords do not match!');
    }
    if (data.newPassword === data.currentPassword) {
      throw new BadRequestException(
        'New password must be different from current password',
      );
    }

    const userId = this.requireUserId(user.sub);
    const record = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!record) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const passwordMatches = await bcrypt.compare(
      data.currentPassword,
      record.password,
    );
    if (!passwordMatches) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const password = await bcrypt.hash(data.newPassword, 10);
    const revoked = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { password },
      });

      return tx.refreshToken.updateMany({
        where: {
          userId,
          revokedAt: null,
          ...(user.sid ? { familyId: { not: user.sid } } : {}),
        },
        data: { revokedAt: new Date() },
      });
    });

    return {
      message: 'Password updated',
      revokedSessions: revoked.count,
    };
  }

  async revokeSession(user: AccessTokenPayload, familyId: string) {
    const userId = this.requireUserId(user.sub);
    await this.revokeFamily(familyId, userId);
    return { message: 'Session revoked' };
  }

  private async rotate(
    record: {
      id: string;
      userId: number;
      familyId: string;
    },
    email: string,
  ) {
    const newTokenId = randomUUID();
    const refreshToken = await this.signRefreshToken({
      userId: record.userId,
      email,
      jti: newTokenId,
      familyId: record.familyId,
    });
    const expiresAt = this.expiryFromToken(refreshToken);
    const tokenHash = this.hashToken(refreshToken);

    const committed = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.refreshToken.updateMany({
        where: {
          id: record.id,
          revokedAt: null,
          replacedByTokenId: null,
        },
        data: {
          revokedAt: new Date(),
          replacedByTokenId: newTokenId,
        },
      });
      if (claimed.count !== 1) {
        return false;
      }

      await tx.refreshToken.create({
        data: {
          id: newTokenId,
          userId: record.userId,
          tokenHash,
          expiresAt,
          familyId: record.familyId,
        },
      });
      return true;
    });

    if (!committed) {
      await this.revokeFamily(record.familyId, record.userId);
      this.unauthorized();
    }

    const accessToken = await this.signAccessToken({
      userId: record.userId,
      email,
      sessionId: record.familyId,
    });

    return { accessToken, refreshToken };
  }

  private async revokePresentedRefreshToken(
    userId: number,
    refreshToken: string,
  ) {
    const payload = await this.verifyRefreshJwt(refreshToken);
    if (this.requireUserId(payload.sub) !== userId) {
      this.unauthorized();
    }

    const record = await this.prisma.refreshToken.findUnique({
      where: { id: payload.jti },
    });
    // Already deleted, or never stored: nothing left to revoke.
    if (!record) {
      return;
    }

    if (
      record.userId !== userId ||
      !this.hashesMatch(record.tokenHash, this.hashToken(refreshToken))
    ) {
      this.unauthorized();
    }

    await this.revokeFamily(record.familyId, userId);
  }

  private async revokeFamily(familyId: string, userId: number) {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async verifyRefreshJwt(refreshToken: string) {
    try {
      const payload = await this.jwtService.verifyAsync<RefreshTokenPayload>(
        refreshToken,
        { secret: process.env.JWT_REFRESH_SECRET },
      );
      if (
        payload.type !== 'refresh' ||
        typeof payload.jti !== 'string' ||
        typeof payload.familyId !== 'string'
      ) {
        this.unauthorized();
      }
      return payload;
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      this.unauthorized();
    }
  }

  private signAccessToken(input: {
    userId: number;
    email: string;
    sessionId: string;
  }) {
    return this.jwtService.signAsync(
      {
        sub: input.userId,
        email: input.email,
        sid: input.sessionId,
        jti: randomUUID(),
        type: 'access' as const,
      },
      {
        secret: process.env.JWT_ACCESS_SECRET,
        expiresIn: ACCESS_TOKEN_TTL,
      },
    );
  }

  private signRefreshToken(input: {
    userId: number;
    email: string;
    jti: string;
    familyId: string;
  }) {
    return this.jwtService.signAsync(
      {
        sub: input.userId,
        email: input.email,
        jti: input.jti,
        familyId: input.familyId,
        type: 'refresh' as const,
      },
      {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: REFRESH_TOKEN_TTL,
      },
    );
  }

  private expiryFromToken(token: string): Date {
    const decoded = this.jwtService.decode(token);
    if (
      !decoded ||
      typeof decoded === 'string' ||
      typeof decoded.exp !== 'number'
    ) {
      this.unauthorized();
    }
    return new Date(decoded.exp * 1000);
  }

  private requireUserId(sub: number): number {
    const userId = Number(sub);
    if (!Number.isInteger(userId)) {
      this.unauthorized();
    }
    return userId;
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private hashesMatch(storedHash: string, presentedHash: string): boolean {
    const stored = Buffer.from(storedHash, 'hex');
    const presented = Buffer.from(presentedHash, 'hex');
    if (stored.length === 0 || stored.length !== presented.length) {
      return false;
    }
    return timingSafeEqual(stored, presented);
  }

  private unauthorized(): never {
    throw new UnauthorizedException('Invalid or expired refresh token');
  }
}
