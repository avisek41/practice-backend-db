import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  clampLimit,
  clampPage,
  normalizeViewerId,
  paginationMeta,
} from '../common/utils/pagination.util.js';
import { nextAvailableSlug, slugify } from '../common/utils/slug.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { CreatePostDto } from './dto/create-post.dto.js';
import { GetPostsQueryDto } from './dto/get-posts-query.dto.js';
import { UpdatePostDto } from './dto/update-post.dto.js';
import { visiblePostsWhere } from './post-visibility.js';
import { normalizeTags, NormalizedTag } from './tag.util.js';

const TAG_SELECT = { id: true, name: true, slug: true } as const;

const POST_LIST_INCLUDE = {
  tags: {
    include: {
      tag: { select: TAG_SELECT },
    },
  },
} as const;

@Injectable()
export class PostsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async create(data: CreatePostDto, authorId: number) {
    const slug = await this.resolveCreateSlug(data);
    const tags = normalizeTags(data.tags);

    const post = await this.prisma.$transaction(async (tx) => {
      const created = await tx.post.create({
        data: {
          title: data.title,
          subtitle: data.subtitle,
          content: data.content,
          published: data.published ?? false,
          slug,
          authorId,
        },
      });
      await this.syncPostTags(tx, created.id, tags);
      return created;
    });

    return this.findOne(post.id, authorId);
  }

  async findAll(query: GetPostsQueryDto, viewerId?: number) {
    const page = clampPage(query.page);
    const limit = clampLimit(query.limit);
    const authorId = normalizeViewerId(viewerId);
    const where = this.buildListWhere(query, authorId);
    const sortBy = query.sortBy ?? 'createdAt';
    const order = query.order ?? 'desc';

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.post.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { [sortBy]: order },
        include: POST_LIST_INCLUDE,
      }),
      this.prisma.post.count({ where }),
    ]);

    return {
      data: rows.map((post) => this.toListPost(post)),
      meta: paginationMeta(total, page, limit),
    };
  }

  async findOne(id: number, viewerId?: number) {
    if (!Number.isInteger(id)) {
      throw new NotFoundException('Post not found');
    }

    const authorId = normalizeViewerId(viewerId);
    const post = await this.prisma.post.findUnique({
      where: { id },
      include: this.detailInclude(authorId),
    });
    return this.toVisibleDetail(post, authorId);
  }

  async findBySlug(slug: string, viewerId?: number) {
    const authorId = normalizeViewerId(viewerId);
    const post = await this.prisma.post.findUnique({
      where: { slug },
      include: this.detailInclude(authorId),
    });
    return this.toVisibleDetail(post, authorId);
  }

  async update(id: number, data: UpdatePostDto, authorId: number) {
    const post = await this.prisma.post.findUnique({ where: { id } });
    if (!post) throw new NotFoundException('Post not found');

    if (post.authorId !== authorId) {
      throw new ForbiddenException(
        "You are not allowed to edit someone else's post!",
      );
    }

    const slug =
      data.slug !== undefined
        ? await this.resolveExplicitSlug(data.slug, id)
        : undefined;
    const tags = data.tags !== undefined ? normalizeTags(data.tags) : undefined;

    await this.prisma.$transaction(async (tx) => {
      await tx.post.update({
        where: { id },
        data: {
          ...(data.title !== undefined ? { title: data.title } : {}),
          ...(data.subtitle !== undefined ? { subtitle: data.subtitle } : {}),
          ...(data.content !== undefined ? { content: data.content } : {}),
          ...(data.published !== undefined ? { published: data.published } : {}),
          ...(slug !== undefined ? { slug } : {}),
        },
      });
      if (tags !== undefined) {
        await tx.postTag.deleteMany({ where: { postId: id } });
        await this.syncPostTags(tx, id, tags);
      }
    });

    return this.findOne(id, authorId);
  }

  async remove(id: number, authorId: number) {
    const post = await this.prisma.post.findUnique({ where: { id } });
    if (!post) throw new NotFoundException('Post not found');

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

  async toggleLike(id: number, userId: number) {
    await this.findOne(id, userId);

    const existing = await this.prisma.postLike.findUnique({
      where: { userId_postId: { userId, postId: id } },
    });

    if (existing) {
      await this.prisma.postLike.delete({
        where: { userId_postId: { userId, postId: id } },
      });
    } else {
      await this.prisma.postLike.create({
        data: { userId, postId: id },
      });
    }

    const likeCount = await this.prisma.postLike.count({
      where: { postId: id },
    });

    return {
      postId: id,
      liked: !existing,
      likeCount,
    };
  }

  async toggleBookmark(id: number, userId: number) {
    await this.findOne(id, userId);

    const existing = await this.prisma.bookmark.findUnique({
      where: { userId_postId: { userId, postId: id } },
    });

    if (existing) {
      await this.prisma.bookmark.delete({
        where: { userId_postId: { userId, postId: id } },
      });
    } else {
      await this.prisma.bookmark.create({
        data: { userId, postId: id },
      });
    }

    return {
      postId: id,
      bookmarked: !existing,
    };
  }

  async getBookmarks(
    userId: number,
    query: { page?: number; limit?: number },
  ) {
    const page = clampPage(query.page);
    const limit = clampLimit(query.limit);
    const where: Prisma.BookmarkWhereInput = {
      userId,
      post: {
        OR: [{ published: true }, { authorId: userId }],
      },
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.bookmark.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          post: {
            include: POST_LIST_INCLUDE,
          },
        },
      }),
      this.prisma.bookmark.count({ where }),
    ]);

    return {
      data: rows.map((row) => this.toListPost(row.post)),
      meta: paginationMeta(total, page, limit),
    };
  }

  private buildListWhere(
    query: GetPostsQueryDto,
    viewerId?: number,
  ): Prisma.PostWhereInput {
    const filters: Prisma.PostWhereInput[] = [
      visiblePostsWhere(query.published, viewerId),
    ];

    const tag = query.tag?.trim();
    if (tag) {
      filters.push({
        tags: {
          some: {
            tag: { slug: slugify(tag, tag.toLowerCase()) },
          },
        },
      });
    }

    const search = query.search?.trim();
    if (search) {
      filters.push({
        OR: [
          { title: { contains: search, mode: 'insensitive' } },
          { subtitle: { contains: search, mode: 'insensitive' } },
          { content: { contains: search, mode: 'insensitive' } },
        ],
      });
    }

    return { AND: filters };
  }

  private detailInclude(viewerId?: number) {
    return {
      tags: {
        include: {
          tag: { select: TAG_SELECT },
        },
      },
      _count: { select: { comments: true, likes: true } },
      ...(viewerId !== undefined
        ? {
            likes: {
              where: { userId: viewerId },
              select: { userId: true },
            },
            bookmarks: {
              where: { userId: viewerId },
              select: { userId: true },
            },
          }
        : {}),
    };
  }

  private toVisibleDetail(
    post: {
      published: boolean;
      authorId: number;
      tags?: Array<{ tag: { id: number; name: string; slug: string } }>;
      likes?: Array<{ userId: number }>;
      bookmarks?: Array<{ userId: number }>;
      _count?: { comments: number; likes: number };
    } | null,
    viewerId?: number,
  ) {
    if (!post || (post.published === false && post.authorId !== viewerId)) {
      throw new NotFoundException('Post not found');
    }

    const { tags, likes, bookmarks, ...rest } = post;
    return {
      ...rest,
      tags: (tags ?? []).map((row) => row.tag),
      likedByMe: viewerId !== undefined ? (likes?.length ?? 0) > 0 : false,
      bookmarkedByMe:
        viewerId !== undefined ? (bookmarks?.length ?? 0) > 0 : false,
    };
  }

  private toListPost(post: {
    tags?: Array<{ tag: { id: number; name: string; slug: string } }>;
  }) {
    const { tags, ...rest } = post;
    return {
      ...rest,
      tags: (tags ?? []).map((row) => row.tag),
    };
  }

  private async resolveCreateSlug(data: CreatePostDto): Promise<string> {
    if (data.slug !== undefined) {
      return this.resolveExplicitSlug(data.slug);
    }
    return this.allocateGeneratedSlug(data.title);
  }

  private async resolveExplicitSlug(
    value: string,
    excludePostId?: number,
  ): Promise<string> {
    const slug = slugify(value);
    const taken = await this.prisma.post.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (taken && taken.id !== excludePostId) {
      throw new ConflictException('Slug already in use');
    }
    return slug;
  }

  private async allocateGeneratedSlug(title: string): Promise<string> {
    const base = slugify(title);
    const existing = await this.prisma.post.findMany({
      where: {
        OR: [{ slug: base }, { slug: { startsWith: `${base}-` } }],
      },
      select: { slug: true },
    });
    return nextAvailableSlug(
      base,
      existing.map((row) => row.slug),
    );
  }

  private async syncPostTags(
    tx: Prisma.TransactionClient,
    postId: number,
    tags: NormalizedTag[],
  ) {
    for (const tag of tags) {
      const record = await tx.tag.upsert({
        where: { slug: tag.slug },
        create: { name: tag.name, slug: tag.slug },
        update: {},
      });
      await tx.postTag.create({
        data: { postId, tagId: record.id },
      });
    }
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
