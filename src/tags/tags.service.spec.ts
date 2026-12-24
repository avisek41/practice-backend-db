import { TagsService } from './tags.service.js';

describe('TagsService', () => {
  it('lists tags sorted by name with published-only post counts', async () => {
    const prisma = {
      tag: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 1,
            name: 'NestJS',
            slug: 'nestjs',
            createdAt: new Date('2024-01-01T00:00:00.000Z'),
            _count: { posts: 2 },
          },
        ]),
      },
    };
    const service = new TagsService(prisma as never);

    const tags = await service.findAll();

    expect(prisma.tag.findMany).toHaveBeenCalledWith({
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        _count: {
          select: {
            posts: {
              where: { post: { published: true } },
            },
          },
        },
      },
    });
    expect(tags[0]._count.posts).toBe(2);
  });
});
