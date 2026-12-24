import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthGuard, OptionalAuthGuard } from '../auth/auth.guard.js';
import { AccessTokenPayload } from '../auth/auth.types.js';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto.js';
import { CommentsService } from './comments.service.js';
import { CreateCommentDto } from './dto/create-comment.dto.js';
import { UpdateCommentDto } from './dto/update-comment.dto.js';

type RequestWithUser = {
  user?: AccessTokenPayload;
};

@ApiTags('comments')
@Controller()
export class CommentsController {
  constructor(private readonly commentsService: CommentsService) {}

  @ApiOperation({
    summary:
      'List comments for a visible post. Drafts are hidden from non-authors.',
  })
  @UseGuards(OptionalAuthGuard)
  @Get('posts/:postId/comments')
  findAll(
    @Request() req: RequestWithUser,
    @Param('postId', ParseIntPipe) postId: number,
    @Query() query: PaginationQueryDto,
  ) {
    return this.commentsService.findAll(postId, query, req.user?.sub);
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: 'Comment on a visible post' })
  @UseGuards(AuthGuard)
  @Post('posts/:postId/comments')
  create(
    @Request() req: { user: AccessTokenPayload },
    @Param('postId', ParseIntPipe) postId: number,
    @Body() body: CreateCommentDto,
  ) {
    return this.commentsService.create(postId, body, req.user.sub);
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: 'Edit a comment you authored' })
  @UseGuards(AuthGuard)
  @Patch('comments/:id')
  update(
    @Request() req: { user: AccessTokenPayload },
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateCommentDto,
  ) {
    return this.commentsService.update(id, body, req.user.sub);
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a comment you authored' })
  @UseGuards(AuthGuard)
  @Delete('comments/:id')
  remove(
    @Request() req: { user: AccessTokenPayload },
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.commentsService.remove(id, req.user.sub);
  }
}
