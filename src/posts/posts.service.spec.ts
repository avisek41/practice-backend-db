import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthGuard, OptionalAuthGuard } from '../auth/auth.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PostsController } from './posts.controller.js';
import { PostsService } from './posts.service.js';

type StoredPost = {
  id: number;
  title: string;
  subtitle: string;
  content: string;
  published: boolean;
  createdAt: Date;
  updatedAt: Date;
  authorId: number;
};

type PostWhere = {
  published?: boolean;
  authorId?: number;
  OR?: PostWhere[];
  AND?: PostWhere[];
};

function seedPosts(): StoredPost[] {
  const rows: Array<[number, boolean, number, string]> = [
    [1, true, 1, '2024-01-01T00:00:00.000Z'],
    [2, true, 1, '2024-01-02T00:00:00.000Z'],
    [3, true, 1, '2024-01-03T00:00:00.000Z'],
    [4, true, 1, '2024-01-04T00:00:00.000Z'],
    [5, true, 2, '2024-01-05T00:00:00.000Z'],
    [6, false, 1, '2024-01-06T00:00:00.000Z'],
    [7, false, 2, '2024-01-07T00:00:00.000Z'],
  ];

  return rows.map(([id, published, authorId, createdAt]) => ({
    id,
    title: `Post ${id}`,
    subtitle: `Subtitle ${id}`,
    content: `Content for post ${id}`,
    published,
    createdAt: new Date(createdAt),
    updatedAt: new Date(createdAt),
    authorId,
  }));
}

function matches(post: StoredPost, where?: PostWhere): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, value]) => {
    if (key === 'OR' && Array.isArray(value)) {
      return value.some((clause) => matches(post, clause));
    }
    if (key === 'AND' && Array.isArray(value)) {
      return value.every((clause) => matches(post, clause));
    }
    return post[key as keyof StoredPost] === value;
  });
}

function createFakePrisma() {
  const posts = seedPosts();

  const list = (args: {
    where?: PostWhere;
    skip?: number;
    take?: number;
    orderBy?: { createdAt?: 'asc' | 'desc' };
  }) => {
    const direction = args.orderBy?.createdAt === 'asc' ? 1 : -1;
    return posts
      .filter((post) => matches(post, args.where))
      .sort(
        (left, right) =>
          (left.createdAt.getTime() - right.createdAt.getTime()) * direction,
      )
      .slice(args.skip ?? 0, (args.skip ?? 0) + (args.take ?? posts.length));
  };

  const prisma = {
    post: {
      findMany: (args: {
        where?: PostWhere;
        skip?: number;
        take?: number;
        orderBy?: { createdAt?: 'asc' | 'desc' };
      }) => Promise.resolve(list(args)),
      count: (args: { where?: PostWhere }) =>
        Promise.resolve(
          posts.filter((post) => matches(post, args.where)).length,
        ),
      findUnique: (args: { where: { id: number } }) =>
        Promise.resolve(
          posts.find((post) => post.id === args.where.id) ?? null,
        ),
    },
    $transaction: (input: unknown) => {
      if (Array.isArray(input)) return Promise.all(input);
      if (typeof input === 'function') return input(prisma);
      return Promise.reject(new Error('Unsupported transaction'));
    },
  };

  return prisma;
}

async function createApp() {
  const moduleRef = await Test.createTestingModule({
    imports: [JwtModule.register({})],
    controllers: [PostsController],
    providers: [
      PostsService,
      AuthGuard,
      OptionalAuthGuard,
      { provide: PrismaService, useValue: createFakePrisma() },
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );
  await app.init();
  return { app, jwt: moduleRef.get(JwtService) };
}

async function withApp(
  run: (harness: { app: INestApplication; jwt: JwtService }) => Promise<void>,
) {
  const harness = await createApp();
  try {
    await run(harness);
  } finally {
    await harness.app.close();
  }
}

function accessToken(jwt: JwtService, sub: number, email: string) {
  return jwt.signAsync(
    { sub, email, sid: `session-${sub}`, type: 'access' },
    { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' },
  );
}

describe('post visibility and pagination', () => {
  const previousAccessSecret = process.env.JWT_ACCESS_SECRET;

  beforeAll(() => {
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
  });

  afterAll(() => {
    process.env.JWT_ACCESS_SECRET = previousAccessSecret;
  });

  it('returns only published posts and pagination metadata to anonymous readers', async () => {
    await withApp(async ({ app }) => {
      const response = await request(app.getHttpServer())
        .get('/posts?nope=1')
        .expect(200);

      expect(response.body.data.map((post: { id: number }) => post.id)).toEqual(
        [5, 4, 3, 2, 1],
      );
      expect(response.body.meta).toEqual({
        total: 5,
        page: 1,
        limit: 10,
        totalPages: 1,
      });
      expect(
        response.body.data.every(
          (post: { published: boolean }) => post.published === true,
        ),
      ).toBe(true);

      const published = await request(app.getHttpServer())
        .get('/posts?published=true')
        .expect(200);
      expect(
        published.body.data.map((post: { id: number }) => post.id),
      ).toEqual([5, 4, 3, 2, 1]);
    });
  });

  it('limits published=false to the author and ignores it for anonymous readers', async () => {
    await withApp(async ({ app, jwt }) => {
      const anonymous = await request(app.getHttpServer())
        .get('/posts?published=false')
        .expect(200);
      expect(
        anonymous.body.data.map((post: { id: number }) => post.id),
      ).toEqual([5, 4, 3, 2, 1]);
      expect(anonymous.body.meta.total).toBe(5);

      const ada = await accessToken(jwt, 1, 'ada@example.com');
      const ownDrafts = await request(app.getHttpServer())
        .get('/posts?published=false')
        .set('Authorization', `Bearer ${ada}`)
        .expect(200);
      expect(
        ownDrafts.body.data.map((post: { id: number }) => post.id),
      ).toEqual([6]);
      expect(ownDrafts.body.meta).toEqual({
        total: 1,
        page: 1,
        limit: 10,
        totalPages: 1,
      });

      const grace = await accessToken(jwt, 2, 'grace@example.com');
      const otherDrafts = await request(app.getHttpServer())
        .get('/posts?published=false')
        .set('Authorization', `Bearer ${grace}`)
        .expect(200);
      expect(
        otherDrafts.body.data.map((post: { id: number }) => post.id),
      ).toEqual([7]);
    });
  });

  it('hides unpublished posts by id unless the requester is the author', async () => {
    await withApp(async ({ app, jwt }) => {
      await request(app.getHttpServer()).get('/posts/6').expect(404);
      await request(app.getHttpServer()).get('/posts/99').expect(404);

      const grace = await accessToken(jwt, 2, 'grace@example.com');
      await request(app.getHttpServer())
        .get('/posts/6')
        .set('Authorization', `Bearer ${grace}`)
        .expect(404);

      const ada = await accessToken(jwt, 1, 'ada@example.com');
      const ownDraft = await request(app.getHttpServer())
        .get('/posts/6')
        .set('Authorization', `Bearer ${ada}`)
        .expect(200);
      expect(ownDraft.body).toMatchObject({
        id: 6,
        published: false,
        authorId: 1,
      });

      const published = await request(app.getHttpServer())
        .get('/posts/5')
        .expect(200);
      expect(published.body).toMatchObject({
        id: 5,
        published: true,
        authorId: 2,
      });
    });
  });

  it('treats an invalid or refresh token as anonymous', async () => {
    await withApp(async ({ app, jwt }) => {
      const invalid = await request(app.getHttpServer())
        .get('/posts/6')
        .set('Authorization', 'Bearer not-a-token')
        .expect(404);
      expect(invalid.body.message).toBe('Post not found');

      const refresh = await jwt.signAsync(
        {
          sub: 1,
          email: 'ada@example.com',
          jti: 'refresh-1',
          familyId: 'family-1',
          type: 'refresh',
        },
        { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '7d' },
      );
      await request(app.getHttpServer())
        .get('/posts/6')
        .set('Authorization', `Bearer ${refresh}`)
        .expect(404);

      const list = await request(app.getHttpServer())
        .get('/posts')
        .set('Authorization', 'Bearer not-a-token')
        .expect(200);
      expect(list.body.data.map((post: { id: number }) => post.id)).toEqual([
        5, 4, 3, 2, 1,
      ]);
    });
  });

  it('returns a page window and clamps page and limit', async () => {
    await withApp(async ({ app }) => {
      const page = await request(app.getHttpServer())
        .get('/posts?page=2&limit=2')
        .expect(200);
      expect(page.body.data.map((post: { id: number }) => post.id)).toEqual([
        3, 2,
      ]);
      expect(page.body.meta).toEqual({
        total: 5,
        page: 2,
        limit: 2,
        totalPages: 3,
      });

      const clamped = await request(app.getHttpServer())
        .get('/posts?page=0&limit=100')
        .expect(200);
      expect(clamped.body.data).toHaveLength(5);
      expect(clamped.body.meta).toEqual({
        total: 5,
        page: 1,
        limit: 50,
        totalPages: 1,
      });

      const pastEnd = await request(app.getHttpServer())
        .get('/posts?page=9&limit=10')
        .expect(200);
      expect(pastEnd.body.data).toEqual([]);
      expect(pastEnd.body.meta).toEqual({
        total: 5,
        page: 9,
        limit: 10,
        totalPages: 1,
      });
    });
  });

  it('rejects query values that are not integers or booleans', async () => {
    await withApp(async ({ app }) => {
      await request(app.getHttpServer()).get('/posts?page=abc').expect(400);
      await request(app.getHttpServer())
        .get('/posts?published=maybe')
        .expect(400);
    });
  });
});
