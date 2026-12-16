import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { CreatePostDto } from './dto/create-post.dto.js';
import { GetPostsQueryDto } from './dto/get-posts-query.dto.js';
import { UpdatePostDto } from './dto/update-post.dto.js';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

@Injectable()
export class PostsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  create(data: CreatePostDto, authorId: number) {
    return this.prisma.post.create({
      data: {
        title: data.title,
        subtitle: data.subtitle,
        content: data.content,
        published: data.published ?? false,
        authorId,
      },
    });
  }

  async findAll(query: GetPostsQueryDto, viewerId?: number) {
    const page = clampPage(query.page);
    const limit = clampLimit(query.limit);
    const where = visiblePostsWhere(
      query.published,
      normalizeViewerId(viewerId),
    );

    const [data, total] = await this.prisma.$transaction([
      this.prisma.post.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.post.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: number, viewerId?: number) {
    if (!Number.isInteger(id)) {
      throw new NotFoundException('Post not found');
    }

    const post = await this.prisma.post.findUnique({ where: { id } });
    const authorId = normalizeViewerId(viewerId);
    if (!post || (post.published === false && post.authorId !== authorId)) {
      throw new NotFoundException('Post not found');
    }
    return post;
  }

  // 👇 1. Tell the Chef to expect the authorId as the 3rd argument
  async update(id: number, data: UpdatePostDto, authorId: number) {
    // 2. Find the post in the database
    const post = await this.prisma.post.findUnique({ where: { id } });
    if (!post) throw new NotFoundException('Post not found');

    // 3. Security Check: Does the token ID match the Post's author ID?
    if (post.authorId !== authorId) {
      throw new ForbiddenException(
        "You are not allowed to edit someone else's post!",
      );
    }
    // 4. If they passed the check, update it!
    return this.prisma.post.update({
      where: { id },
      data,
    });
  }

  async remove(id: number, authorId: number) {
    // 1. Find the post in the database
    const post = await this.prisma.post.findUnique({ where: { id } });
    if (!post) throw new NotFoundException('Post not found');

    // 2. Security Check: Does the token ID match the Post's author ID?
    if (post.authorId !== authorId) {
      throw new ForbiddenException(
        "You are not allowed to delete someone else's post!",
      );
    }
    if (post.coverImagePath) {
      await this.storage.deleteFile(post.coverImagePath);
    }
    return this.prisma.post.delete({ where: { id } });
  }

  async uploadCover(
    id: number,
    authorId: number,
    file: { buffer: Buffer; mimetype: string; originalname: string },
  ) {
    const post = await this.findOwnedPost(id, authorId);
    const previousPath = post.coverImagePath;
    const uploaded = await this.storage.uploadPostCover(id, file);
    const updated = await this.prisma.post.update({
      where: { id },
      data: {
        coverImageUrl: uploaded.url,
        coverImagePath: uploaded.path,
      },
    });
    if (previousPath) {
      await this.storage.deleteFile(previousPath);
    }
    return updated;
  }

  async removeCover(id: number, authorId: number) {
    const post = await this.findOwnedPost(id, authorId);
    if (post.coverImagePath) {
      await this.storage.deleteFile(post.coverImagePath);
    }
    return this.prisma.post.update({
      where: { id },
      data: {
        coverImageUrl: null,
        coverImagePath: null,
      },
    });
  }

  private async findOwnedPost(id: number, authorId: number) {
    const post = await this.prisma.post.findUnique({ where: { id } });
    if (!post) throw new NotFoundException('Post not found');
    if (post.authorId !== authorId) {
      throw new ForbiddenException(
        "You are not allowed to edit someone else's post!",
      );
    }
    return post;
  }
}

function clampPage(page?: number): number {
  if (page === undefined || !Number.isFinite(page)) return DEFAULT_PAGE;
  return Math.max(DEFAULT_PAGE, Math.trunc(page));
}

function clampLimit(limit?: number): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(limit)));
}

function normalizeViewerId(viewerId?: number): number | undefined {
  if (viewerId === undefined) return undefined;
  const id = Number(viewerId);
  return Number.isInteger(id) ? id : undefined;
}

// Drafts belong to their author. Everyone else, including anonymous callers
// who pass published=false, receives published posts only.
function visiblePostsWhere(
  published: boolean | undefined,
  viewerId?: number,
): Prisma.PostWhereInput {
  if (published === false && viewerId !== undefined) {
    return { published: false, authorId: viewerId };
  }
  return { published: true };
}
