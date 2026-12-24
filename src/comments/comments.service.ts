import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  clampLimit,
  clampPage,
  paginationMeta,
} from '../common/utils/pagination.util.js';
import { PostsService } from '../posts/posts.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateCommentDto } from './dto/create-comment.dto.js';
import { UpdateCommentDto } from './dto/update-comment.dto.js';

const COMMENT_AUTHOR_SELECT = {
  author: { select: { id: true, email: true } },
} as const;

@Injectable()
export class CommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postsService: PostsService,
  ) {}

  async findAll(
    postId: number,
    query: { page?: number; limit?: number },
    viewerId?: number,
  ) {
    await this.postsService.findOne(postId, viewerId);

    const page = clampPage(query.page);
    const limit = clampLimit(query.limit);
    const where = { postId };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.comment.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'asc' },
        include: COMMENT_AUTHOR_SELECT,
      }),
      this.prisma.comment.count({ where }),
    ]);

    return {
      data,
      meta: paginationMeta(total, page, limit),
    };
  }

  async create(
    postId: number,
    data: CreateCommentDto,
    authorId: number,
  ) {
    await this.postsService.findOne(postId, authorId);

    return this.prisma.comment.create({
      data: {
        content: data.content,
        postId,
        authorId,
      },
      include: COMMENT_AUTHOR_SELECT,
    });
  }

  async update(id: number, data: UpdateCommentDto, authorId: number) {
    const comment = await this.findOwnedComment(id, authorId);
    return this.prisma.comment.update({
      where: { id: comment.id },
      data: { content: data.content },
      include: COMMENT_AUTHOR_SELECT,
    });
  }

  async remove(id: number, authorId: number) {
    const comment = await this.findOwnedComment(id, authorId);
    return this.prisma.comment.delete({
      where: { id: comment.id },
      include: COMMENT_AUTHOR_SELECT,
    });
  }

  private async findOwnedComment(id: number, authorId: number) {
    const comment = await this.prisma.comment.findUnique({ where: { id } });
    if (!comment) throw new NotFoundException('Comment not found');
    if (comment.authorId !== authorId) {
      throw new ForbiddenException(
        "You are not allowed to edit someone else's comment!",
      );
    }
    return comment;
  }
}
