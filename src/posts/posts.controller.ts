import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Patch,
  Delete,
  UseGuards,
  Request,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { AuthGuard, OptionalAuthGuard } from '../auth/auth.guard.js';
import { AccessTokenPayload } from '../auth/auth.types.js';
import { CreatePostDto } from './dto/create-post.dto.js';
import { GetPostsQueryDto } from './dto/get-posts-query.dto.js';
import { PostsService } from './posts.service.js';
import { UpdatePostDto } from './dto/update-post.dto.js';

type RequestWithUser = {
  user?: AccessTokenPayload;
};

@Controller('posts')
export class PostsController {
  // We inject the service here!
  constructor(private readonly postsService: PostsService) {}
  // 👇 The Bouncer stands right here!
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post()
  create(
    @Request() req: { user: AccessTokenPayload },
    @Body() body: CreatePostDto,
  ) {
    const authorId = req.user.sub;

    return this.postsService.create(body, authorId);
  }

  @ApiOperation({
    summary:
      'List posts. Anonymous callers see published posts. Authors can pass published=false to list their own drafts.',
  })
  @UseGuards(OptionalAuthGuard)
  @Get()
  findAll(@Request() req: RequestWithUser, @Query() query: GetPostsQueryDto) {
    return this.postsService.findAll(query, req.user?.sub);
  }

  @ApiOperation({
    summary:
      'Get one post. Unpublished posts are visible only to their author.',
  })
  @UseGuards(OptionalAuthGuard)
  @Get(':id')
  findOne(@Request() req: RequestWithUser, @Param('id') id: string) {
    return this.postsService.findOne(Number(id), req.user?.sub);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Patch(':id')
  update(
    @Request() req: { user: AccessTokenPayload },
    @Param('id') id: string,
    @Body() body: UpdatePostDto,
  ) {
    const authorId = req.user.sub; // Grab their ID from the token
    return this.postsService.update(Number(id), body, authorId);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Delete(':id')
  remove(
    @Request() req: { user: AccessTokenPayload },
    @Param('id') id: string,
  ) {
    const authorId = req.user.sub; // Grab their ID from the token
    return this.postsService.remove(Number(id), authorId);
  }
}
