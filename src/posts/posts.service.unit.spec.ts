import {
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PostsService } from './posts.service.js';

type PostRow = {
  id: number;
  title: string;
  slug: string;
  subtitle: string;
  content: string;
  published: boolean;
  authorId: number;
  coverImagePath: string | null;
  tags: Array<{ tag: { id: number; name: string; slug: string } }>;
  likes: Array<{ userId: number }>;
  bookmarks: Array<{ userId: number }>;
  _count: { comments: number; likes: number };
};

function publishedPost(overrides: Partial<PostRow> = {}): PostRow {
  return {
    id: 1,
    title: 'Hello World',
    slug: 'hello-world',
    subtitle: 'Deck',
    content: 'Long enough content',
    published: true,
    authorId: 1,
    coverImagePath: null,
    tags: [{ tag: { id: 9, name: 'NestJS', slug: 'nestjs' } }],
    likes: [],
    bookmarks: [],
    _count: { comments: 2, likes: 3 },
    ...overrides,
  };
}

function createPrismaMock() {
  return {
    post: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    tag: {
      upsert: vi.fn(),
    },
    postTag: {
      create: vi.fn(),
      deleteMany: vi.fn(),
    },
    postLike: {
      findUnique: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
      count: vi.fn(),
    },
    bookmark: {
      findUnique: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    $transaction: vi.fn(),
  };
}

describe('PostsService phase 8', () => {
  const storage = {
    uploadPostCover: vi.fn(),
    deleteFile: vi.fn(),
  };

  function createService() {
    const prisma = createPrismaMock();
    prisma.$transaction.mockImplementation(async (input: unknown) => {
      if (Array.isArray(input)) return Promise.all(input);
      if (typeof input === 'function') return input(prisma);
      throw new Error('Unsupported transaction');
    });
    const service = new PostsService(prisma as never, storage as never);
    return { service, prisma };
  }

  it('creates a unique slug from the title and suffixes collisions', async () => {
    const { service, prisma } = createService();
    prisma.post.findMany.mockResolvedValue([{ slug: 'hello-world' }]);
    prisma.post.create.mockResolvedValue({ id: 10 });
    prisma.tag.upsert.mockResolvedValue({ id: 1 });
    prisma.post.findUnique.mockResolvedValue(
      publishedPost({ id: 10, slug: 'hello-world-2' }),
    );

    const created = await service.create(
      {
        title: 'Hello World',
        subtitle: 'Deck',
        content: 'Long enough content',
      },
      1,
    );

    expect(prisma.post.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ slug: 'hello-world-2', authorId: 1 }),
    });
    expect(created.slug).toBe('hello-world-2');
  });

  it('rejects an explicit slug that is already taken', async () => {
    const { service, prisma } = createService();
    prisma.post.findUnique.mockResolvedValue({ id: 4 });

    await expect(
      service.create(
        {
          title: 'Hello World',
          subtitle: 'Deck',
          content: 'Long enough content',
          slug: 'Taken Slug',
        },
        1,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('looks up a post by slug and hides another author draft', async () => {
    const { service, prisma } = createService();
    prisma.post.findUnique.mockResolvedValue(
      publishedPost({ published: false, authorId: 1, slug: 'secret-draft' }),
    );

    await expect(service.findBySlug('secret-draft')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.findBySlug('secret-draft', 2)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    const own = await service.findBySlug('secret-draft', 1);
    expect(own).toMatchObject({
      slug: 'secret-draft',
      likedByMe: false,
      bookmarkedByMe: false,
      tags: [{ id: 9, name: 'NestJS', slug: 'nestjs' }],
      _count: { comments: 2, likes: 3 },
    });
  });

  it('keeps the slug stable on content edits and replaces tags when provided', async () => {
    const { service, prisma } = createService();
    prisma.post.findUnique
      .mockResolvedValueOnce({
        id: 1,
        authorId: 1,
        slug: 'hello-world',
      })
      .mockResolvedValueOnce(publishedPost({ title: 'Updated title' }));
    prisma.post.update.mockResolvedValue({});
    prisma.postTag.deleteMany.mockResolvedValue({ count: 1 });
    prisma.tag.upsert.mockResolvedValue({ id: 3, name: 'Prisma', slug: 'prisma' });
    prisma.postTag.create.mockResolvedValue({});

    await service.update(
      1,
      { title: 'Updated title', tags: ['Prisma'] },
      1,
    );

    expect(prisma.post.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { title: 'Updated title' },
    });
    expect(prisma.postTag.deleteMany).toHaveBeenCalledWith({
      where: { postId: 1 },
    });
    expect(prisma.tag.upsert).toHaveBeenCalledWith({
      where: { slug: 'prisma' },
      create: { name: 'Prisma', slug: 'prisma' },
      update: {},
    });
  });

  it('builds search, tag, and sort filters without exposing drafts', async () => {
    const { service, prisma } = createService();
    prisma.post.findMany.mockResolvedValue([]);
    prisma.post.count.mockResolvedValue(0);

    await service.findAll(
      {
        tag: 'Nest JS',
        search: '  hello  ',
        sortBy: 'updatedAt',
        order: 'asc',
      },
      undefined,
    );

    expect(prisma.post.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { published: true },
            { tags: { some: { tag: { slug: 'nest-js' } } } },
            {
              OR: [
                { title: { contains: 'hello', mode: 'insensitive' } },
                { subtitle: { contains: 'hello', mode: 'insensitive' } },
                { content: { contains: 'hello', mode: 'insensitive' } },
              ],
            },
          ],
        },
        orderBy: { updatedAt: 'asc' },
      }),
    );
  });

  it('returns 404 when liking or bookmarking another author draft', async () => {
    const { service, prisma } = createService();
    prisma.post.findUnique.mockResolvedValue(
      publishedPost({ published: false, authorId: 1 }),
    );

    await expect(service.toggleLike(1, 2)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.toggleBookmark(1, 2)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.postLike.create).not.toHaveBeenCalled();
    expect(prisma.bookmark.create).not.toHaveBeenCalled();
  });

  it('toggles likes and bookmarks on and off', async () => {
    const { service, prisma } = createService();
    prisma.post.findUnique.mockResolvedValue(publishedPost());
    prisma.postLike.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ userId: 2, postId: 1 });
    prisma.postLike.create.mockResolvedValue({});
    prisma.postLike.delete.mockResolvedValue({});
    prisma.postLike.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    await expect(service.toggleLike(1, 2)).resolves.toEqual({
      postId: 1,
      liked: true,
      likeCount: 1,
    });
    await expect(service.toggleLike(1, 2)).resolves.toEqual({
      postId: 1,
      liked: false,
      likeCount: 0,
    });

    prisma.bookmark.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ userId: 2, postId: 1 });
    prisma.bookmark.create.mockResolvedValue({});
    prisma.bookmark.delete.mockResolvedValue({});

    await expect(service.toggleBookmark(1, 2)).resolves.toEqual({
      postId: 1,
      bookmarked: true,
    });
    await expect(service.toggleBookmark(1, 2)).resolves.toEqual({
      postId: 1,
      bookmarked: false,
    });
  });

  it('omits other authors unpublished posts from bookmarks', async () => {
    const { service, prisma } = createService();
    prisma.bookmark.findMany.mockResolvedValue([]);
    prisma.bookmark.count.mockResolvedValue(0);

    await service.getBookmarks(2, { page: 1, limit: 10 });

    expect(prisma.bookmark.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 2,
          post: {
            OR: [{ published: true }, { authorId: 2 }],
          },
        },
      }),
    );
  });
});
