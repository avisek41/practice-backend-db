import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthGuard, OptionalAuthGuard } from '../auth/auth.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { MAX_COVER_IMAGE_BYTES } from './cover-image.validator.js';
import { PostsController } from './posts.controller.js';
import { PostsService } from './posts.service.js';

type StoredPost = {
  id: number;
  title: string;
  slug: string;
  subtitle: string;
  content: string;
  published: boolean;
  coverImageUrl: string | null;
  coverImagePath: string | null;
  createdAt: Date;
  updatedAt: Date;
  authorId: number;
  tags: Array<{ tag: { id: number; name: string; slug: string } }>;
  _count: { comments: number; likes: number };
};

type StorageMock = {
  uploadPostCover: ReturnType<typeof vi.fn>;
  deleteFile: ReturnType<typeof vi.fn>;
};

type PostWhere = {
  published?: boolean;
  authorId?: number;
  slug?: string;
  OR?: PostWhere[];
  AND?: PostWhere[];
  tags?: unknown;
  title?: unknown;
  subtitle?: unknown;
  content?: unknown;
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
    slug: `post-${id}`,
    subtitle: `Subtitle ${id}`,
    content: `Content for post ${id}`,
    published,
    coverImageUrl: null,
    coverImagePath: null,
    createdAt: new Date(createdAt),
    updatedAt: new Date(createdAt),
    authorId,
    tags: [],
    _count: { comments: 0, likes: 0 },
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
    if (
      key === 'tags' ||
      key === 'title' ||
      key === 'subtitle' ||
      key === 'content'
    ) {
      return true;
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
    orderBy?: { createdAt?: 'asc' | 'desc'; updatedAt?: 'asc' | 'desc' };
  }) => {
    const field = args.orderBy?.updatedAt ? 'updatedAt' : 'createdAt';
    const direction =
      (args.orderBy?.updatedAt ?? args.orderBy?.createdAt) === 'asc' ? 1 : -1;
    return posts
      .filter((post) => matches(post, args.where))
      .sort(
        (left, right) =>
          (left[field].getTime() - right[field].getTime()) * direction,
      )
      .slice(args.skip ?? 0, (args.skip ?? 0) + (args.take ?? posts.length));
  };

  const prisma = {
    post: {
      findMany: (args: {
        where?: PostWhere & {
          OR?: Array<{ slug?: string | { startsWith: string } }>;
        };
        skip?: number;
        take?: number;
        orderBy?: { createdAt?: 'asc' | 'desc'; updatedAt?: 'asc' | 'desc' };
      }) => {
        if (args.where?.OR) {
          return Promise.resolve(
            posts
              .filter((post) =>
                args.where?.OR?.some((clause) => {
                  if (typeof clause.slug === 'string') {
                    return post.slug === clause.slug;
                  }
                  if (
                    clause.slug &&
                    typeof clause.slug === 'object' &&
                    'startsWith' in clause.slug
                  ) {
                    return post.slug.startsWith(clause.slug.startsWith);
                  }
                  return false;
                }),
              )
              .map((post) => ({ slug: post.slug })),
          );
        }
        return Promise.resolve(list(args));
      },
      count: (args: { where?: PostWhere }) =>
        Promise.resolve(
          posts.filter((post) => matches(post, args.where)).length,
        ),
      findUnique: (args: {
        where: { id?: number; slug?: string };
        select?: { id?: boolean };
      }) => {
        const post = posts.find((row) => {
          if (args.where.id !== undefined) return row.id === args.where.id;
          if (args.where.slug !== undefined) return row.slug === args.where.slug;
          return false;
        });
        if (!post) return Promise.resolve(null);
        if (args.select?.id) return Promise.resolve({ id: post.id });
        return Promise.resolve({ ...post });
      },
      update: (args: { where: { id: number }; data: Partial<StoredPost> }) => {
        const post = posts.find((row) => row.id === args.where.id);
        if (!post) return Promise.reject(new Error('Post not found'));
        Object.assign(post, args.data, { updatedAt: new Date() });
        return Promise.resolve({ ...post });
      },
      delete: (args: { where: { id: number } }) => {
        const index = posts.findIndex((row) => row.id === args.where.id);
        if (index < 0) return Promise.reject(new Error('Post not found'));
        const [removed] = posts.splice(index, 1);
        return Promise.resolve(removed);
      },
      create: (args: {
        data: {
          title: string;
          slug: string;
          subtitle: string;
          content: string;
          published?: boolean;
          authorId: number;
        };
      }) => {
        const now = new Date('2024-02-01T00:00:00.000Z');
        const post: StoredPost = {
          id: Math.max(...posts.map((row) => row.id)) + 1,
          title: args.data.title,
          slug: args.data.slug,
          subtitle: args.data.subtitle,
          content: args.data.content,
          published: args.data.published ?? false,
          coverImageUrl: null,
          coverImagePath: null,
          createdAt: now,
          updatedAt: now,
          authorId: args.data.authorId,
          tags: [],
          _count: { comments: 0, likes: 0 },
        };
        posts.push(post);
        return Promise.resolve({ ...post });
      },
    },
    tag: {
      upsert: () => Promise.resolve({ id: 1, name: 'tag', slug: 'tag' }),
    },
    postTag: {
      create: () => Promise.resolve({}),
      deleteMany: () => Promise.resolve({ count: 0 }),
    },
    postLike: {
      findUnique: () => Promise.resolve(null),
      create: () => Promise.resolve({}),
      delete: () => Promise.resolve({}),
      count: () => Promise.resolve(0),
    },
    bookmark: {
      findUnique: () => Promise.resolve(null),
      create: () => Promise.resolve({}),
      delete: () => Promise.resolve({}),
      findMany: () => Promise.resolve([]),
      count: () => Promise.resolve(0),
    },
    $transaction: (input: unknown) => {
      if (Array.isArray(input)) return Promise.all(input);
      if (typeof input === 'function') return input(prisma);
      return Promise.reject(new Error('Unsupported transaction'));
    },
  };

  return { prisma, posts };
}

function createStorageMock(): StorageMock {
  let sequence = 0;
  return {
    uploadPostCover: vi.fn(
      async (postId: number, file: { mimetype: string }) => {
        sequence += 1;
        const extension =
          file.mimetype === 'image/png'
            ? 'png'
            : file.mimetype === 'image/webp'
              ? 'webp'
              : 'jpg';
        const path = `posts/${postId}/file-${sequence}.${extension}`;
        return { url: `https://cdn.example/${path}`, path };
      },
    ),
    deleteFile: vi.fn(async () => undefined),
  };
}

async function createApp() {
  const fake = createFakePrisma();
  const storage = createStorageMock();
  const moduleRef = await Test.createTestingModule({
    imports: [JwtModule.register({})],
    controllers: [PostsController],
    providers: [
      PostsService,
      AuthGuard,
      OptionalAuthGuard,
      { provide: PrismaService, useValue: fake.prisma },
      { provide: StorageService, useValue: storage },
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
  return {
    app,
    jwt: moduleRef.get(JwtService),
    posts: fake.posts,
    storage,
  };
}

async function withApp(
  run: (harness: {
    app: INestApplication;
    jwt: JwtService;
    posts: StoredPost[];
    storage: StorageMock;
  }) => Promise<void>,
) {
  const harness = await createApp();
  try {
    await run(harness);
  } finally {
    await harness.app.close();
  }
}

function imageBuffer(kind: 'jpeg' | 'png' | 'webp', size = 64): Buffer {
  const buffer = Buffer.alloc(size);
  if (kind === 'jpeg') {
    buffer[0] = 0xff;
    buffer[1] = 0xd8;
    buffer[2] = 0xff;
    return buffer;
  }
  if (kind === 'png') {
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer);
    return buffer;
  }
  buffer.write('RIFF', 0);
  buffer.write('WEBP', 8);
  return buffer;
}

function uploadCover(
  app: INestApplication,
  id: number,
  token: string,
  file: Buffer,
  contentType: string,
  filename = 'cover.bin',
) {
  return request(app.getHttpServer())
    .post(`/posts/${id}/cover`)
    .set('Authorization', `Bearer ${token}`)
    .attach('file', file, { filename, contentType });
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

  it('uploads a cover and deletes the previous object when replacing it', async () => {
    await withApp(async ({ app, jwt, posts, storage }) => {
      const ada = await accessToken(jwt, 1, 'ada@example.com');
      const fresh = await uploadCover(
        app,
        2,
        ada,
        imageBuffer('jpeg'),
        'image/jpeg',
        'ignored.jpg',
      ).expect(201);

      expect(fresh.body).toMatchObject({
        id: 2,
        coverImageUrl: 'https://cdn.example/posts/2/file-1.jpg',
        coverImagePath: 'posts/2/file-1.jpg',
      });
      expect(storage.deleteFile).not.toHaveBeenCalled();
      expect(storage.uploadPostCover).toHaveBeenCalledWith(
        2,
        expect.objectContaining({
          mimetype: 'image/jpeg',
          originalname: 'ignored.jpg',
        }),
      );

      const existing = posts.find((post) => post.id === 1);
      if (!existing) throw new Error('missing seed post');
      existing.coverImagePath = 'posts/1/original.png';
      existing.coverImageUrl = 'https://cdn.example/posts/1/original.png';

      const replaced = await uploadCover(
        app,
        1,
        ada,
        imageBuffer('png'),
        'image/png',
        'not-the-object-key.jpg',
      ).expect(201);

      expect(replaced.body).toMatchObject({
        id: 1,
        coverImageUrl: 'https://cdn.example/posts/1/file-2.png',
        coverImagePath: 'posts/1/file-2.png',
      });
      expect(storage.deleteFile).toHaveBeenCalledTimes(1);
      expect(storage.deleteFile).toHaveBeenCalledWith('posts/1/original.png');
      expect(storage.uploadPostCover.mock.invocationCallOrder[1]).toBeLessThan(
        storage.deleteFile.mock.invocationCallOrder[0],
      );
    });
  });

  it('rejects cover changes for a missing post or a different author', async () => {
    await withApp(async ({ app, jwt, posts, storage }) => {
      const ada = await accessToken(jwt, 1, 'ada@example.com');
      const grace = await accessToken(jwt, 2, 'grace@example.com');
      const file = imageBuffer('jpeg');
      const post = posts.find((item) => item.id === 1);
      if (!post) throw new Error('missing seed post');
      post.coverImagePath = 'posts/1/original.png';
      post.coverImageUrl = 'https://cdn.example/posts/1/original.png';

      await request(app.getHttpServer())
        .post('/posts/1/cover')
        .attach('file', file, {
          filename: 'cover.jpg',
          contentType: 'image/jpeg',
        })
        .expect(401);

      await uploadCover(app, 99, ada, file, 'image/jpeg', 'cover.jpg').expect(
        404,
      );
      await uploadCover(app, 1, grace, file, 'image/jpeg', 'cover.jpg').expect(
        403,
      );
      await request(app.getHttpServer())
        .delete('/posts/99/cover')
        .set('Authorization', `Bearer ${ada}`)
        .expect(404);
      await request(app.getHttpServer())
        .delete('/posts/1/cover')
        .set('Authorization', `Bearer ${grace}`)
        .expect(403);
      await request(app.getHttpServer())
        .delete('/posts/1')
        .set('Authorization', `Bearer ${grace}`)
        .expect(403);

      expect(storage.uploadPostCover).not.toHaveBeenCalled();
      expect(storage.deleteFile).not.toHaveBeenCalled();
      expect(post.coverImagePath).toBe('posts/1/original.png');
    });
  });

  it('rejects a missing, mistyped, or oversized cover file', async () => {
    await withApp(async ({ app, jwt, storage }) => {
      const ada = await accessToken(jwt, 1, 'ada@example.com');

      await request(app.getHttpServer())
        .post('/posts/1/cover')
        .set('Authorization', `Bearer ${ada}`)
        .expect(400);

      await uploadCover(
        app,
        1,
        ada,
        Buffer.from('not-an-image'),
        'image/jpeg',
        'cover.jpg',
      ).expect(400);

      await uploadCover(
        app,
        1,
        ada,
        imageBuffer('png'),
        'image/jpeg',
        'cover.jpg',
      ).expect(400);

      await uploadCover(
        app,
        1,
        ada,
        imageBuffer('jpeg', MAX_COVER_IMAGE_BYTES + 1),
        'image/jpeg',
        'huge.jpg',
      ).expect(400);

      expect(storage.uploadPostCover).not.toHaveBeenCalled();
    });
  });

  it('clears cover storage when the cover or the post is deleted', async () => {
    await withApp(async ({ app, jwt, posts, storage }) => {
      const ada = await accessToken(jwt, 1, 'ada@example.com');
      const post = posts.find((item) => item.id === 1);
      const other = posts.find((item) => item.id === 3);
      if (!post || !other) throw new Error('missing seed post');
      post.coverImagePath = 'posts/1/original.png';
      post.coverImageUrl = 'https://cdn.example/posts/1/original.png';

      const cleared = await request(app.getHttpServer())
        .delete('/posts/1/cover')
        .set('Authorization', `Bearer ${ada}`)
        .expect(200);

      expect(cleared.body.coverImageUrl).toBeNull();
      expect(cleared.body.coverImagePath).toBeNull();
      expect(storage.deleteFile).toHaveBeenCalledWith('posts/1/original.png');

      storage.deleteFile.mockClear();
      await request(app.getHttpServer())
        .delete('/posts/1/cover')
        .set('Authorization', `Bearer ${ada}`)
        .expect(200);
      expect(storage.deleteFile).not.toHaveBeenCalled();

      other.coverImagePath = 'posts/3/keep.webp';
      other.coverImageUrl = 'https://cdn.example/posts/3/keep.webp';
      await request(app.getHttpServer())
        .delete('/posts/3')
        .set('Authorization', `Bearer ${ada}`)
        .expect(200);
      expect(storage.deleteFile).toHaveBeenCalledWith('posts/3/keep.webp');
      await request(app.getHttpServer()).get('/posts/3').expect(404);

      storage.deleteFile.mockClear();
      await request(app.getHttpServer())
        .delete('/posts/2')
        .set('Authorization', `Bearer ${ada}`)
        .expect(200);
      expect(storage.deleteFile).not.toHaveBeenCalled();
    });
  });

  it('creates a draft unless the author sets published, and can publish later', async () => {
    await withApp(async ({ app, jwt }) => {
      const ada = await accessToken(jwt, 1, 'ada@example.com');
      const grace = await accessToken(jwt, 2, 'grace@example.com');
      const payload = {
        title: 'A published note',
        subtitle: 'Short deck',
        content: 'Long enough content',
      };

      const draft = await request(app.getHttpServer())
        .post('/posts')
        .set('Authorization', `Bearer ${ada}`)
        .send(payload)
        .expect(201);
      expect(draft.body).toMatchObject({
        title: payload.title,
        subtitle: payload.subtitle,
        published: false,
        authorId: 1,
      });
      await request(app.getHttpServer())
        .get(`/posts/${draft.body.id}`)
        .expect(404);

      const published = await request(app.getHttpServer())
        .post('/posts')
        .set('Authorization', `Bearer ${ada}`)
        .send({ ...payload, title: 'Live on create', published: true })
        .expect(201);
      expect(published.body.published).toBe(true);
      await request(app.getHttpServer())
        .get(`/posts/${published.body.id}`)
        .expect(200);

      await request(app.getHttpServer())
        .patch(`/posts/${draft.body.id}`)
        .set('Authorization', `Bearer ${grace}`)
        .send({ published: true })
        .expect(403);
      await request(app.getHttpServer())
        .get(`/posts/${draft.body.id}`)
        .expect(404);

      const updated = await request(app.getHttpServer())
        .patch(`/posts/${draft.body.id}`)
        .set('Authorization', `Bearer ${ada}`)
        .send({ published: true })
        .expect(200);
      expect(updated.body.published).toBe(true);
      await request(app.getHttpServer())
        .get(`/posts/${draft.body.id}`)
        .expect(200);
    });
  });

  it('rejects a missing subtitle and a non-boolean published flag', async () => {
    await withApp(async ({ app, jwt }) => {
      const ada = await accessToken(jwt, 1, 'ada@example.com');
      const payload = {
        title: 'A published note',
        content: 'Long enough content',
      };

      await request(app.getHttpServer())
        .post('/posts')
        .set('Authorization', `Bearer ${ada}`)
        .send(payload)
        .expect(400);
      await request(app.getHttpServer())
        .post('/posts')
        .set('Authorization', `Bearer ${ada}`)
        .send({ ...payload, subtitle: 'Short deck', published: 'yes' })
        .expect(400);
      await request(app.getHttpServer())
        .patch('/posts/1')
        .set('Authorization', `Bearer ${ada}`)
        .send({ published: 'yes' })
        .expect(400);
    });
  });

  it('rejects non-integer post ids with 400', async () => {
    await withApp(async ({ app, jwt }) => {
      const ada = await accessToken(jwt, 1, 'ada@example.com');

      await request(app.getHttpServer()).get('/posts/abc').expect(400);
      await request(app.getHttpServer()).get('/posts/1.5').expect(400);
      await request(app.getHttpServer())
        .patch('/posts/abc')
        .set('Authorization', `Bearer ${ada}`)
        .send({ title: 'Still long enough' })
        .expect(400);
      await request(app.getHttpServer())
        .delete('/posts/abc')
        .set('Authorization', `Bearer ${ada}`)
        .expect(400);
      await request(app.getHttpServer())
        .post('/posts/abc/cover')
        .set('Authorization', `Bearer ${ada}`)
        .expect(400);
      await request(app.getHttpServer())
        .delete('/posts/abc/cover')
        .set('Authorization', `Bearer ${ada}`)
        .expect(400);
    });
  });
});
