import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { PrismaExceptionFilter } from '../common/filters/prisma-exception.filter.js';
import { PostsService } from '../posts/posts.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsersController } from '../users/users.controller.js';
import { UsersService } from '../users/users.service.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';

const PASSWORD = 'password123';

const SEEDED_AT = new Date('2024-01-02T00:00:00.000Z');

type UserSelect = Partial<Record<keyof StoredUser, boolean>>;

type ListedPost = {
  id: number;
  title: string;
  published: boolean;
};

type StoredUser = {
  id: number;
  email: string;
  password: string;
  createdAt: Date;
  posts: ListedPost[];
};

type UserListSelect = {
  id?: boolean;
  email?: boolean;
  createdAt?: boolean;
  password?: boolean;
  posts?: boolean | { where?: { published?: boolean } };
};

function projectUser(user: StoredUser, select?: UserSelect) {
  if (!select) return user;
  const projected: Partial<StoredUser> = {};
  for (const key of Object.keys(select) as (keyof StoredUser)[]) {
    if (select[key]) projected[key] = user[key] as never;
  }
  return projected;
}

type StoredRefreshToken = {
  id: string;
  userId: number;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedByTokenId: string | null;
  familyId: string;
  createdAt: Date;
};

type RefreshClaims = {
  jti: string;
  familyId: string;
  type: string;
  sub: number;
};

type AccessClaims = {
  sid: string;
  type: string;
  sub: number;
};

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

type FakePrisma = {
  user: {
    findUnique: (args: {
      where: { email?: string; id?: number };
      select?: UserSelect;
    }) => Promise<StoredUser | Partial<StoredUser> | null>;
    create: (args: {
      data: { email: string; password: string };
    }) => Promise<StoredUser>;
    findMany: (args?: {
      skip?: number;
      take?: number;
      orderBy?: { id?: 'asc' | 'desc' };
      select?: UserSelect;
    }) => Promise<Array<StoredUser | Partial<StoredUser>>>;
    count: () => Promise<number>;
  };
  refreshToken: {
    create: (args: {
      data: Omit<
        StoredRefreshToken,
        'revokedAt' | 'replacedByTokenId' | 'createdAt'
      > &
        Partial<StoredRefreshToken>;
    }) => Promise<StoredRefreshToken>;
    findUnique: (args: {
      where: { id: string };
    }) => Promise<StoredRefreshToken | null>;
    updateMany: (args: {
      where: Record<string, unknown>;
      data: Partial<StoredRefreshToken>;
    }) => Promise<{ count: number }>;
  };
  $transaction: {
    <T>(callback: (tx: FakePrisma) => Promise<T>): Promise<T>;
    <T>(operations: Promise<T>[]): Promise<T[]>;
  };
};

function createFakePrisma() {
  const users: StoredUser[] = [];
  const refreshTokens: StoredRefreshToken[] = [];
  const userQueries: unknown[] = [];

  const matches = (row: StoredRefreshToken, where: Record<string, unknown>) =>
    Object.entries(where).every(
      ([key, value]) => row[key as keyof StoredRefreshToken] === value,
    );

  const prisma: FakePrisma = {
    user: {
      findUnique: async (args: {
        where: { email?: string; id?: number };
        select?: UserSelect;
      }) => {
        userQueries.push(args);
        const user =
          users.find((row) => {
            if (args.where.email !== undefined) {
              return row.email === args.where.email;
            }
            if (args.where.id !== undefined) return row.id === args.where.id;
            return false;
          }) ?? null;
        if (!user) return null;
        return projectUser(user, args.select);
      },
      create: async ({
        data,
      }: {
        data: { email: string; password: string };
      }) => {
        if (users.some((user) => user.email === data.email)) {
          throw new Prisma.PrismaClientKnownRequestError(
            'Unique constraint failed on the fields: (`email`)',
            {
              code: 'P2002',
              clientVersion: '6.19.3',
              meta: { target: ['email'] },
            },
          );
        }
        const user: StoredUser = {
          id: users.length + 1,
          email: data.email,
          password: data.password,
          createdAt: new Date(),
          posts: [],
        };
        users.push(user);
        return user;
      },
      findMany: async (args?: {
        skip?: number;
        take?: number;
        orderBy?: { id?: 'asc' | 'desc' };
        select?: UserListSelect;
      }) => {
        userQueries.push(args ?? {});
        const ordered = [...users].sort((left, right) =>
          args?.orderBy?.id === 'desc' ? right.id - left.id : left.id - right.id,
        );
        const start = args?.skip ?? 0;
        const end = args?.take === undefined ? undefined : start + args.take;
        return ordered.slice(start, end).map((user) => {
          const select = args?.select;
          if (!select) return user;
          const projected: Partial<StoredUser> = {};
          if (select.id) projected.id = user.id;
          if (select.email) projected.email = user.email;
          if (select.createdAt) projected.createdAt = user.createdAt;
          if (select.password) projected.password = user.password;
          if (select.posts) {
            const where =
              typeof select.posts === 'object' ? select.posts.where : undefined;
            projected.posts =
              where?.published === undefined
                ? user.posts
                : user.posts.filter(
                    (post) => post.published === where.published,
                  );
          }
          return projected;
        });
      },
      count: async () => users.length,
    },
    refreshToken: {
      create: async ({
        data,
      }: {
        data: Omit<
          StoredRefreshToken,
          'revokedAt' | 'replacedByTokenId' | 'createdAt'
        > &
          Partial<StoredRefreshToken>;
      }) => {
        const row: StoredRefreshToken = {
          revokedAt: null,
          replacedByTokenId: null,
          createdAt: new Date(),
          ...data,
        };
        refreshTokens.push(row);
        return row;
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        refreshTokens.find((token) => token.id === where.id) ?? null,
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Partial<StoredRefreshToken>;
      }) => {
        let count = 0;
        for (const token of refreshTokens) {
          if (matches(token, where)) {
            Object.assign(token, data);
            count += 1;
          }
        }
        return { count };
      },
    },
    $transaction: ((input: unknown) => {
      if (Array.isArray(input)) return Promise.all(input);
      if (typeof input === 'function') {
        return (input as (tx: FakePrisma) => Promise<unknown>)(prisma);
      }
      throw new Error('Unsupported transaction');
    }) as FakePrisma['$transaction'],
  };

  return { prisma, users, refreshTokens, userQueries };
}

function decode<T>(jwt: JwtService, token: string): T {
  const decoded = jwt.decode(token);
  if (!decoded || typeof decoded === 'string') {
    throw new Error('expected a JWT payload');
  }
  return decoded as T;
}

async function createHarness(emails: string[]) {
  const fake = createFakePrisma();
  for (const email of emails) {
    fake.users.push({
      id: fake.users.length + 1,
      email,
      password: await bcrypt.hash(PASSWORD, 4),
      createdAt: SEEDED_AT,
      posts: [],
    });
  }

  const moduleRef = await Test.createTestingModule({
    imports: [JwtModule.register({ global: true })],
    controllers: [AuthController, UsersController],
    providers: [
      AuthService,
      AuthGuard,
      UsersService,
      { provide: PrismaService, useValue: fake.prisma },
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new PrismaExceptionFilter());
  await app.init();

  return {
    app,
    jwt: moduleRef.get(JwtService),
    refreshTokens: fake.refreshTokens,
    userQueries: fake.userQueries,
    users: fake.users,
  };
}

async function withApp(
  emails: string[],
  run: (harness: Awaited<ReturnType<typeof createHarness>>) => Promise<void>,
) {
  const harness = await createHarness(emails);
  try {
    await run(harness);
  } finally {
    await harness.app.close();
  }
}

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function login(app: INestApplication, email: string) {
  return request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password: PASSWORD });
}

describe('refresh token lifecycle', () => {
  const previousAccessSecret = process.env.JWT_ACCESS_SECRET;
  const previousRefreshSecret = process.env.JWT_REFRESH_SECRET;

  beforeAll(() => {
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
  });

  afterAll(() => {
    process.env.JWT_ACCESS_SECRET = previousAccessSecret;
    process.env.JWT_REFRESH_SECRET = previousRefreshSecret;
  });

  it('stores a hash of the refresh token on login, not the plaintext', async () => {
    await withApp(['ada@example.com'], async ({ app, jwt, refreshTokens }) => {
      const response = await login(app, 'ada@example.com').expect(200);
      const refreshToken = response.body.refreshToken as string;
      const access = decode<AccessClaims>(jwt, response.body.accessToken);
      const refresh = decode<RefreshClaims>(jwt, refreshToken);

      expect(refreshTokens).toHaveLength(1);
      expect(refreshTokens[0]).toMatchObject({
        id: refresh.jti,
        userId: refresh.sub,
        familyId: refresh.familyId,
        tokenHash: sha256(refreshToken),
        revokedAt: null,
        replacedByTokenId: null,
      });
      expect(refreshTokens[0].tokenHash).not.toBe(refreshToken);
      expect(JSON.stringify(refreshTokens[0])).not.toContain(refreshToken);
      expect(access.sid).toBe(refresh.familyId);
      expect(access.type).toBe('access');
      expect(refresh.type).toBe('refresh');
    });
  });

  it('stores a hash when signup issues tokens', async () => {
    await withApp([], async ({ app, refreshTokens }) => {
      const response = await request(app.getHttpServer())
        .post('/users')
        .send({
          email: 'new@example.com',
          password: PASSWORD,
          confirmPassword: PASSWORD,
        })
        .expect(201);

      expect(refreshTokens).toHaveLength(1);
      expect(refreshTokens[0].tokenHash).toBe(
        sha256(response.body.refreshToken),
      );
      expect(refreshTokens[0].tokenHash).not.toBe(response.body.refreshToken);
    });
  });

  it('rotates a valid refresh token from the body or bearer header', async () => {
    await withApp(['ada@example.com'], async ({ app, jwt, refreshTokens }) => {
      const first = await login(app, 'ada@example.com').expect(200);
      const original = decode<RefreshClaims>(jwt, first.body.refreshToken);

      const rotated = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: first.body.refreshToken })
        .expect(200);

      expect(rotated.body.accessToken).not.toBe(first.body.accessToken);
      expect(rotated.body.refreshToken).not.toBe(first.body.refreshToken);

      const next = decode<RefreshClaims>(jwt, rotated.body.refreshToken);
      const previous = refreshTokens.find((token) => token.id === original.jti);
      const current = refreshTokens.find((token) => token.id === next.jti);

      expect(previous?.revokedAt).toBeInstanceOf(Date);
      expect(previous?.replacedByTokenId).toBe(next.jti);
      expect(current).toMatchObject({
        familyId: original.familyId,
        tokenHash: sha256(rotated.body.refreshToken),
        revokedAt: null,
        replacedByTokenId: null,
      });
      expect(decode<AccessClaims>(jwt, rotated.body.accessToken).sid).toBe(
        original.familyId,
      );

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: rotated.body.refreshToken, extra: true })
        .expect(400);

      const fromHeader = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Authorization', `Bearer ${rotated.body.refreshToken}`)
        .expect(200);

      expect(fromHeader.body.refreshToken).not.toBe(rotated.body.refreshToken);
      expect(
        decode<RefreshClaims>(jwt, fromHeader.body.refreshToken).familyId,
      ).toBe(original.familyId);
    });
  });

  it('rejects reuse of a rotated refresh token and revokes the family', async () => {
    await withApp(['ada@example.com', 'grace@example.com'], async ({ app }) => {
      const ada = await login(app, 'ada@example.com').expect(200);
      const grace = await login(app, 'grace@example.com').expect(200);
      const rotated = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: ada.body.refreshToken })
        .expect(200);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: ada.body.refreshToken })
        .expect(401);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: rotated.body.refreshToken })
        .expect(401);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Authorization', `Bearer ${grace.body.refreshToken}`)
        .expect(200);
    });
  });

  it('revokes the session on logout so a later refresh fails', async () => {
    await withApp(['ada@example.com'], async ({ app, refreshTokens }) => {
      const first = await login(app, 'ada@example.com').expect(200);

      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${first.body.accessToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${first.body.accessToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: first.body.refreshToken })
        .expect(401);

      expect(refreshTokens[0].revokedAt).toBeInstanceOf(Date);
    });
  });

  it('revokes the presented refresh token family on logout', async () => {
    await withApp(['ada@example.com', 'grace@example.com'], async ({ app }) => {
      const ada = await login(app, 'ada@example.com').expect(200);
      const grace = await login(app, 'grace@example.com').expect(200);

      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${ada.body.accessToken}`)
        .send({ refreshToken: grace.body.refreshToken })
        .expect(401);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: grace.body.refreshToken })
        .expect(200);

      const again = await login(app, 'ada@example.com').expect(200);
      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${again.body.accessToken}`)
        .send({ refreshToken: again.body.refreshToken })
        .expect(200);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: again.body.refreshToken })
        .expect(401);
    });
  });

  it('rejects an expired refresh token without revoking other sessions', async () => {
    await withApp(['ada@example.com'], async ({ app, jwt, refreshTokens }) => {
      const ada = await login(app, 'ada@example.com').expect(200);
      const expired = await jwt.signAsync(
        {
          sub: 1,
          email: 'ada@example.com',
          jti: '00000000-0000-4000-8000-000000000002',
          familyId: '00000000-0000-4000-8000-000000000003',
          type: 'refresh',
        },
        {
          secret: process.env.JWT_REFRESH_SECRET,
          expiresIn: '-10s',
        },
      );
      refreshTokens.push({
        id: '00000000-0000-4000-8000-000000000002',
        userId: 1,
        tokenHash: sha256(expired),
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        replacedByTokenId: null,
        familyId: '00000000-0000-4000-8000-000000000003',
        createdAt: new Date(),
      });

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: expired })
        .expect(401);

      const planted = refreshTokens.find(
        (token) => token.id === '00000000-0000-4000-8000-000000000002',
      );
      expect(planted?.revokedAt).toBeNull();
      expect(planted?.replacedByTokenId).toBeNull();

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: ada.body.refreshToken })
        .expect(200);
    });
  });

  it('rejects an unknown refresh token', async () => {
    await withApp(['ada@example.com'], async ({ app, jwt, refreshTokens }) => {
      const ada = await login(app, 'ada@example.com').expect(200);
      const unknown = await jwt.signAsync(
        {
          sub: 1,
          email: 'ada@example.com',
          jti: '00000000-0000-4000-8000-000000000010',
          familyId: '00000000-0000-4000-8000-000000000011',
          type: 'refresh',
        },
        { secret: process.env.JWT_REFRESH_SECRET, expiresIn: '7d' },
      );

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: unknown })
        .expect(401);

      expect(
        refreshTokens.some(
          (token) => token.id === '00000000-0000-4000-8000-000000000010',
        ),
      ).toBe(false);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: ada.body.refreshToken })
        .expect(200);
    });
  });

  it('rejects a refresh token whose stored hash does not match', async () => {
    await withApp(['ada@example.com'], async ({ app, refreshTokens }) => {
      const ada = await login(app, 'ada@example.com').expect(200);
      refreshTokens[0].tokenHash = 'ab'.repeat(32);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: ada.body.refreshToken })
        .expect(401);

      expect(refreshTokens[0].revokedAt).toBeNull();
    });
  });

  it('rejects logout without an access token', async () => {
    await withApp(['ada@example.com'], async ({ app }) => {
      await request(app.getHttpServer()).post('/auth/logout').expect(401);
    });
  });

  it('compiles the app with auth wired to the shared prisma provider', async () => {
    const previousUrl = process.env.SUPABASE_URL;
    const previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const previousBucket = process.env.SUPABASE_STORAGE_BUCKET;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
    process.env.SUPABASE_STORAGE_BUCKET = 'post-covers';

    const fake = createFakePrisma();
    try {
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(PrismaService)
        .useValue(fake.prisma)
        .compile();

      expect(moduleRef.get(AuthService)).toBeInstanceOf(AuthService);
      expect(moduleRef.get(UsersService)).toBeInstanceOf(UsersService);
      expect(moduleRef.get(PostsService)).toBeInstanceOf(PostsService);
      expect(moduleRef.get(PrismaService)).toBe(fake.prisma);
      await moduleRef.close();
    } finally {
      restoreEnv('SUPABASE_URL', previousUrl);
      restoreEnv('SUPABASE_SERVICE_ROLE_KEY', previousKey);
      restoreEnv('SUPABASE_STORAGE_BUCKET', previousBucket);
    }
  });

  it('omits password hashes when listing users', async () => {
    await withApp(['ada@example.com'], async ({ app, userQueries }) => {
      const response = await request(app.getHttpServer())
        .get('/users')
        .expect(200);

      expect(response.body).toEqual({
        data: [
          {
            id: 1,
            email: 'ada@example.com',
            createdAt: SEEDED_AT.toISOString(),
            posts: [],
          },
        ],
        meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
      });
      expect(JSON.stringify(response.body)).not.toContain('password');
      expect(userQueries).toContainEqual({
        skip: 0,
        take: 10,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          email: true,
          createdAt: true,
          posts: { where: { published: true } },
        },
      });
    });
  });

  it('omits unpublished posts when listing users', async () => {
    await withApp(['ada@example.com'], async ({ app, users }) => {
      users[0]?.posts.push(
        { id: 10, title: 'Published note', published: true },
        { id: 11, title: 'Secret draft', published: false },
      );

      const response = await request(app.getHttpServer())
        .get('/users')
        .expect(200);

      expect(response.body.data[0].posts).toEqual([
        { id: 10, title: 'Published note', published: true },
      ]);
      expect(JSON.stringify(response.body)).not.toContain('Secret draft');
    });
  });

  it('returns the authenticated profile from GET /users/me', async () => {
    await withApp(['ada@example.com'], async ({ app, userQueries }) => {
      const loginResponse = await login(app, 'ada@example.com').expect(200);

      const response = await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${loginResponse.body.accessToken}`)
        .expect(200);

      expect(response.body).toEqual({
        id: 1,
        email: 'ada@example.com',
        createdAt: SEEDED_AT.toISOString(),
      });
      expect(response.body.password).toBeUndefined();
      expect(userQueries).toContainEqual({
        where: { id: 1 },
        select: {
          id: true,
          email: true,
          createdAt: true,
        },
      });
    });
  });

  it('rejects GET /users/me without an access token', async () => {
    await withApp(['ada@example.com'], async ({ app }) => {
      await request(app.getHttpServer()).get('/users/me').expect(401);

      const loginResponse = await login(app, 'ada@example.com').expect(200);
      await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${loginResponse.body.refreshToken}`)
        .expect(401);
    });
  });

  it('maps a duplicate email (P2002) to 409', async () => {
    await withApp(['ada@example.com'], async ({ app, refreshTokens }) => {
      const response = await request(app.getHttpServer())
        .post('/users')
        .send({
          email: 'ada@example.com',
          password: PASSWORD,
          confirmPassword: PASSWORD,
        })
        .expect(409);

      expect(response.body).toEqual({
        statusCode: 409,
        message: 'Unique constraint failed',
        error: 'Conflict',
      });
      expect(refreshTokens).toHaveLength(0);
    });
  });
});

describe('AuthService session polish', () => {
  const currentUser = {
    sub: 7,
    email: 'ada@example.com',
    sid: 'family-current',
  };

  function createPrismaMock() {
    return {
      user: {
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      refreshToken: {
        findMany: vi.fn(),
        updateMany: vi.fn(),
      },
      $transaction: vi.fn(),
    };
  }

  function createService() {
    const prisma = createPrismaMock();
    prisma.$transaction.mockImplementation(async (input: unknown) => {
      if (typeof input === 'function') return input(prisma);
      throw new Error('Unsupported transaction');
    });
    const service = new AuthService(prisma as never, {} as never);
    return { service, prisma };
  }

  it('lists only active sessions, marks the current family, and never exposes tokenHash', async () => {
    const { service, prisma } = createService();
    const createdAt = new Date('2026-01-02T00:00:00.000Z');
    const expiresAt = new Date('2026-01-09T00:00:00.000Z');
    prisma.refreshToken.findMany.mockResolvedValue([
      {
        id: 'token-1',
        familyId: 'family-current',
        createdAt,
        expiresAt,
        tokenHash: 'should-not-leak',
      },
      {
        id: 'token-2',
        familyId: 'family-other',
        createdAt,
        expiresAt,
        tokenHash: 'also-secret',
      },
    ]);

    const sessions = await service.listSessions(currentUser);

    expect(prisma.refreshToken.findMany).toHaveBeenCalledWith({
      where: {
        userId: 7,
        revokedAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        familyId: true,
        createdAt: true,
        expiresAt: true,
      },
    });
    expect(sessions).toEqual([
      {
        id: 'token-1',
        familyId: 'family-current',
        createdAt,
        expiresAt,
        isCurrent: true,
      },
      {
        id: 'token-2',
        familyId: 'family-other',
        createdAt,
        expiresAt,
        isCurrent: false,
      },
    ]);
    expect(JSON.stringify(sessions)).not.toContain('tokenHash');
    expect(JSON.stringify(sessions)).not.toContain('should-not-leak');
  });

  it('revokes every active session for the authenticated user only', async () => {
    const { service, prisma } = createService();
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 3 });

    await expect(service.logoutAll(currentUser)).resolves.toEqual({
      message: 'Logged out from all sessions',
      revokedSessions: 3,
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 7, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('updates the password hash, keeps the current family, and revokes other families', async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue({
      id: 7,
      email: 'ada@example.com',
      password: await bcrypt.hash('password123', 4),
    });
    prisma.user.update.mockResolvedValue({});
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });

    await expect(
      service.changePassword(currentUser, {
        currentPassword: 'password123',
        newPassword: 'new-password',
        confirmNewPassword: 'new-password',
      }),
    ).resolves.toEqual({
      message: 'Password updated',
      revokedSessions: 2,
    });

    const updatedHash = prisma.user.update.mock.calls[0][0].data.password;
    expect(updatedHash).not.toBe('new-password');
    await expect(bcrypt.compare('new-password', updatedHash)).resolves.toBe(
      true,
    );
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 7,
        revokedAt: null,
        familyId: { not: 'family-current' },
      },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('rejects a wrong current password with 401', async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue({
      id: 7,
      password: await bcrypt.hash('password123', 4),
    });

    await expect(
      service.changePassword(currentUser, {
        currentPassword: 'wrong-password',
        newPassword: 'new-password',
        confirmNewPassword: 'new-password',
      }),
    ).rejects.toMatchObject({
      status: 401,
      message: 'Current password is incorrect',
    });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('rejects mismatched confirmation with 400', async () => {
    const { service, prisma } = createService();

    await expect(
      service.changePassword(currentUser, {
        currentPassword: 'password123',
        newPassword: 'new-password',
        confirmNewPassword: 'different-password',
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'Passwords do not match!',
    });
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects reusing the current password with 400', async () => {
    const { service, prisma } = createService();

    await expect(
      service.changePassword(currentUser, {
        currentPassword: 'password123',
        newPassword: 'password123',
        confirmNewPassword: 'password123',
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'New password must be different from current password',
    });
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('revokes every active session when the access token has no sid', async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue({
      id: 7,
      password: await bcrypt.hash('password123', 4),
    });
    prisma.user.update.mockResolvedValue({});
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 4 });

    await expect(
      service.changePassword(
        { sub: 7, email: 'ada@example.com' },
        {
          currentPassword: 'password123',
          newPassword: 'new-password',
          confirmNewPassword: 'new-password',
        },
      ),
    ).resolves.toEqual({
      message: 'Password updated',
      revokedSessions: 4,
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 7, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('revokes a single session family for the caller userId only', async () => {
    const { service, prisma } = createService();
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.revokeSession(currentUser, 'family-other'),
    ).resolves.toEqual({ message: 'Session revoked' });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { familyId: 'family-other', userId: 7, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });
});
