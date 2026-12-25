import { UsersService } from './users.service.js';

function createPrismaMock() {
  return {
    user: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    $transaction: vi.fn(),
  };
}

describe('UsersService.findAll', () => {
  function createService() {
    const prisma = createPrismaMock();
    prisma.$transaction.mockImplementation(async (input: unknown) => {
      if (Array.isArray(input)) return Promise.all(input);
      throw new Error('Unsupported transaction');
    });
    const service = new UsersService(prisma as never, {} as never);
    return { service, prisma };
  }

  it('paginates with skip/take, deterministic order, and meta', async () => {
    const { service, prisma } = createService();
    const rows = [
      {
        id: 11,
        email: 'a@example.com',
        createdAt: new Date('2026-01-01'),
        posts: [],
      },
    ];
    prisma.user.findMany.mockResolvedValue(rows);
    prisma.user.count.mockResolvedValue(21);

    await expect(service.findAll({ page: 2, limit: 10 })).resolves.toEqual({
      data: rows,
      meta: { total: 21, page: 2, limit: 10, totalPages: 3 },
    });

    expect(prisma.user.findMany).toHaveBeenCalledWith({
      skip: 10,
      take: 10,
      orderBy: { id: 'asc' },
      select: {
        id: true,
        email: true,
        createdAt: true,
        posts: {
          where: { published: true },
        },
      },
    });
    expect(prisma.user.count).toHaveBeenCalledWith();
  });

  it('clamps missing or invalid pagination to defaults and never selects password', async () => {
    const { service, prisma } = createService();
    prisma.user.findMany.mockResolvedValue([]);
    prisma.user.count.mockResolvedValue(0);

    await expect(service.findAll({})).resolves.toEqual({
      data: [],
      meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
    });

    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 0,
        take: 10,
        orderBy: { id: 'asc' },
      }),
    );

    const select = prisma.user.findMany.mock.calls[0][0].select;
    expect(select).toEqual({
      id: true,
      email: true,
      createdAt: true,
      posts: {
        where: { published: true },
      },
    });
    expect(select.password).toBeUndefined();

    await service.findAll({ page: 0, limit: 999 });
    expect(prisma.user.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        skip: 0,
        take: 50,
      }),
    );
  });
});
