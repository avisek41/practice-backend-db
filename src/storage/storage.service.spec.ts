import {
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { StorageService } from './storage.service.js';

const supabase = vi.hoisted(() => {
  const upload = vi.fn();
  const remove = vi.fn();
  const getPublicUrl = vi.fn();
  const from = vi.fn(() => ({ upload, remove, getPublicUrl }));
  const createClient = vi.fn(() => ({
    storage: { from },
  }));
  return { upload, remove, getPublicUrl, from, createClient };
});

vi.mock('@supabase/supabase-js', () => ({
  createClient: supabase.createClient,
}));

const ENV_KEYS = [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_STORAGE_BUCKET',
] as const;

describe('StorageService', () => {
  const previousEnv = new Map<string, string | undefined>();

  beforeAll(() => {
    for (const key of ENV_KEYS) previousEnv.set(key, process.env[key]);
  });

  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
    process.env.SUPABASE_STORAGE_BUCKET = 'post-covers';
    supabase.upload.mockReset();
    supabase.remove.mockReset();
    supabase.getPublicUrl.mockReset();
    supabase.from.mockClear();
    supabase.createClient.mockClear();
    supabase.upload.mockResolvedValue({
      data: { path: 'stored' },
      error: null,
    });
    supabase.remove.mockResolvedValue({ data: [], error: null });
    supabase.getPublicUrl.mockImplementation((path: string) => ({
      data: { publicUrl: `https://cdn.example/post-covers/${path}` },
    }));
  });

  afterAll(() => {
    for (const key of ENV_KEYS) {
      const value = previousEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('fails clearly when required Supabase env vars are missing', () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(() => new StorageService()).toThrow(
      /Missing Supabase storage configuration: SUPABASE_SERVICE_ROLE_KEY/,
    );
    expect(supabase.createClient).not.toHaveBeenCalled();
  });

  it('uploads a cover under a mime-derived key and returns the public URL', async () => {
    const service = new StorageService();
    const file = {
      buffer: Buffer.from('png-bytes'),
      mimetype: 'image/png',
      originalname: '../../weird name.jpg',
    };

    const result = await service.uploadPostCover(4, file);

    expect(result.path).toMatch(
      /^posts\/4\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/,
    );
    expect(result.path).not.toContain('weird');
    expect(result.url).toBe(`https://cdn.example/post-covers/${result.path}`);
    expect(supabase.createClient).toHaveBeenCalledWith(
      'https://example.supabase.co',
      'test-service-role-key',
      {
        auth: { persistSession: false, autoRefreshToken: false },
      },
    );
    expect(supabase.from).toHaveBeenCalledWith('post-covers');
    expect(supabase.upload).toHaveBeenCalledWith(result.path, file.buffer, {
      contentType: 'image/png',
      upsert: false,
    });
    expect(supabase.getPublicUrl).toHaveBeenCalledWith(result.path);
  });

  it.each([
    ['image/jpeg', 'jpg'],
    ['image/webp', 'webp'],
  ])('uses the %s extension %s', async (mimetype, extension) => {
    const service = new StorageService();
    const result = await service.uploadPostCover(9, {
      buffer: Buffer.from('image'),
      mimetype,
      originalname: 'cover.exe',
    });

    expect(result.path.endsWith(`.${extension}`)).toBe(true);
    expect(result.path).not.toContain('cover.exe');
  });

  it('rejects a MIME type that is not an allowed image', async () => {
    const service = new StorageService();
    await expect(
      service.uploadPostCover(1, {
        buffer: Buffer.from('MZ'),
        mimetype: 'application/x-msdownload',
        originalname: 'cover.jpg',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(supabase.upload).not.toHaveBeenCalled();
  });

  it('surfaces a storage upload failure without returning a URL', async () => {
    supabase.upload.mockResolvedValue({
      data: null,
      error: { message: 'bucket missing' },
    });
    const service = new StorageService();

    await expect(
      service.uploadPostCover(1, {
        buffer: Buffer.from('png'),
        mimetype: 'image/png',
        originalname: 'cover.png',
      }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('deletes an object and ignores an already missing file', async () => {
    const service = new StorageService();
    await service.deleteFile('posts/1/old.png');
    expect(supabase.remove).toHaveBeenCalledWith(['posts/1/old.png']);

    supabase.remove.mockResolvedValue({
      data: null,
      error: { message: 'Object not found', statusCode: 404 },
    });
    await expect(
      service.deleteFile('posts/1/gone.png'),
    ).resolves.toBeUndefined();
  });

  it('throws when deleting a file fails for another reason', async () => {
    supabase.remove.mockResolvedValue({
      data: null,
      error: { message: 'permission denied', statusCode: 403 },
    });
    const service = new StorageService();

    await expect(service.deleteFile('posts/1/old.png')).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });
});
