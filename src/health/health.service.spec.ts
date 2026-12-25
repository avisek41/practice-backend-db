import { ServiceUnavailableException } from '@nestjs/common';
import { HealthService } from './health.service.js';

describe('HealthService', () => {
  it('returns ok when the database ping succeeds', async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    };
    const service = new HealthService(prisma as never);

    await expect(service.check()).resolves.toEqual({
      status: 'ok',
      database: 'up',
    });
    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
  });

  it('throws 503 without leaking database error details', async () => {
    const prisma = {
      $queryRaw: vi
        .fn()
        .mockRejectedValue(
          new Error(
            'connect ECONNREFUSED postgresql://user:secret@localhost:5432/db',
          ),
        ),
    };
    const service = new HealthService(prisma as never);

    try {
      await service.check();
      throw new Error('expected health check to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      const response = (error as ServiceUnavailableException).getResponse();
      expect(response).toEqual({ status: 'error', database: 'down' });
      expect(JSON.stringify(response)).not.toContain('ECONNREFUSED');
      expect(JSON.stringify(response)).not.toContain('postgresql://');
      expect(JSON.stringify(response)).not.toContain('secret');
    }
  });
});
