import {
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { CommentsService } from './comments.service.js';

describe('CommentsService', () => {
  const prisma = {
    comment: {
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    $transaction: vi.fn(),
  };
  const postsService = {
    findOne: vi.fn(),
  };

  const service = new CommentsService(prisma as never, postsService as never);

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation(async (input: unknown) => {
      if (Array.isArray(input)) return Promise.all(input);
      throw new Error('Unsupported transaction');
    });
  });

  it('creates a comment on a visible post', async () => {
    postsService.findOne.mockResolvedValue({ id: 1, published: true });
    prisma.comment.create.mockResolvedValue({
      id: 5,
      content: 'Nice post',
      postId: 1,
      authorId: 2,
      author: { id: 2, email: 'grace@example.com' },
    });

    const created = await service.create(1, { content: 'Nice post' }, 2);

    expect(postsService.findOne).toHaveBeenCalledWith(1, 2);
    expect(prisma.comment.create).toHaveBeenCalledWith({
      data: { content: 'Nice post', postId: 1, authorId: 2 },
      include: { author: { select: { id: true, email: true } } },
    });
    expect(created.author).toEqual({ id: 2, email: 'grace@example.com' });
    expect(created.author).not.toHaveProperty('password');
  });

  it('lists comments oldest-first with pagination metadata', async () => {
    postsService.findOne.mockResolvedValue({ id: 1, published: true });
    prisma.comment.findMany.mockResolvedValue([
      {
        id: 1,
        content: 'First',
        author: { id: 1, email: 'ada@example.com' },
      },
    ]);
    prisma.comment.count.mockResolvedValue(1);

    const result = await service.findAll(1, { page: 1, limit: 10 }, undefined);

    expect(prisma.comment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { postId: 1 },
        orderBy: { createdAt: 'asc' },
        include: { author: { select: { id: true, email: true } } },
      }),
    );
    expect(result.meta).toEqual({
      total: 1,
      page: 1,
      limit: 10,
      totalPages: 1,
    });
  });

  it('returns 404 when the post is a draft the viewer cannot see', async () => {
    postsService.findOne.mockRejectedValue(new NotFoundException('Post not found'));

    await expect(
      service.findAll(6, { page: 1, limit: 10 }, 2),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.create(6, { content: 'Nope' }, 2),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.comment.create).not.toHaveBeenCalled();
  });

  it('forbids a non-author from editing or deleting a comment', async () => {
    prisma.comment.findUnique.mockResolvedValue({
      id: 8,
      authorId: 1,
      content: 'Mine',
    });

    await expect(
      service.update(8, { content: 'Hacked' }, 2),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.remove(8, 2)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('returns 404 when the comment does not exist', async () => {
    prisma.comment.findUnique.mockResolvedValue(null);

    await expect(
      service.update(99, { content: 'Missing' }, 1),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(99, 1)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
