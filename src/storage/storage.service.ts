import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

type StorageError = {
  message: string;
  status?: number;
  statusCode?: string | number;
};

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: SupabaseClient;
  private readonly bucket: string;

  constructor() {
    const url = readEnv('SUPABASE_URL');
    const serviceRoleKey = readEnv('SUPABASE_SERVICE_ROLE_KEY');
    const bucket = readEnv('SUPABASE_STORAGE_BUCKET');
    const missing = [
      ['SUPABASE_URL', url],
      ['SUPABASE_SERVICE_ROLE_KEY', serviceRoleKey],
      ['SUPABASE_STORAGE_BUCKET', bucket],
    ]
      .filter(([, value]) => !value)
      .map(([name]) => name);

    if (!url || !serviceRoleKey || !bucket) {
      throw new Error(
        `Missing Supabase storage configuration: ${missing.join(', ')}. Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET.`,
      );
    }

    this.bucket = bucket;
    this.client = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }

  async uploadPostCover(
    postId: number,
    file: { buffer: Buffer; mimetype: string; originalname: string },
  ): Promise<{ url: string; path: string }> {
    const extension = EXTENSION_BY_MIME[file.mimetype];
    if (!extension) {
      throw new BadRequestException(
        'Cover image must be a JPEG, PNG, or WebP file',
      );
    }

    const path = `posts/${postId}/${randomUUID()}.${extension}`;
    const { error } = await this.client.storage
      .from(this.bucket)
      .upload(path, file.buffer, {
        contentType: file.mimetype,
        upsert: false,
      });
    if (error) {
      this.logger.error(
        `Cover upload failed for post ${postId}: ${error.message}`,
      );
      throw new InternalServerErrorException('Failed to upload cover image');
    }

    const { data } = this.client.storage.from(this.bucket).getPublicUrl(path);
    if (!data.publicUrl) {
      throw new InternalServerErrorException(
        'Failed to resolve cover image URL',
      );
    }

    return { url: data.publicUrl, path };
  }

  async deleteFile(path: string): Promise<void> {
    const { error } = await this.client.storage
      .from(this.bucket)
      .remove([path]);
    if (!error || isMissingObject(error)) {
      if (error) {
        this.logger.warn(`Storage object already missing: ${path}`);
      }
      return;
    }

    this.logger.error(
      `Failed to delete storage object ${path}: ${error.message}`,
    );
    throw new InternalServerErrorException('Failed to delete cover image');
  }
}

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function isMissingObject(error: StorageError): boolean {
  const status = Number(error.statusCode ?? error.status);
  if (status === 404) return true;
  return /not found|does not exist/i.test(error.message);
}
