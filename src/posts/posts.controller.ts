import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Patch,
  Delete,
  UseGuards,
  UseFilters,
  UseInterceptors,
  Request,
  Query,
  ParseIntPipe,
  UploadedFile,
  ParseFilePipe,
  MaxFileSizeValidator,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
} from '@nestjs/swagger';
import multer from 'multer';
import { AuthGuard, OptionalAuthGuard } from '../auth/auth.guard.js';
import { AccessTokenPayload } from '../auth/auth.types.js';
import { CoverUploadExceptionFilter } from './cover-upload.exception-filter.js';
import {
  CoverImageValidator,
  MAX_COVER_IMAGE_BYTES,
} from './cover-image.validator.js';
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
  findOne(
    @Request() req: RequestWithUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.postsService.findOne(id, req.user?.sub);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Patch(':id')
  update(
    @Request() req: { user: AccessTokenPayload },
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdatePostDto,
  ) {
    const authorId = req.user.sub; // Grab their ID from the token
    return this.postsService.update(id, body, authorId);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Delete(':id')
  remove(
    @Request() req: { user: AccessTokenPayload },
    @Param('id', ParseIntPipe) id: number,
  ) {
    const authorId = req.user.sub; // Grab their ID from the token
    return this.postsService.remove(id, authorId);
  }

  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiOperation({
    summary: 'Upload or replace the cover image for a post you authored',
  })
  @UseGuards(AuthGuard)
  @UseFilters(CoverUploadExceptionFilter)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: multer.memoryStorage(),
      limits: { fileSize: MAX_COVER_IMAGE_BYTES },
    }),
  )
  @Post(':id/cover')
  uploadCover(
    @Request() req: { user: AccessTokenPayload },
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile(
      new ParseFilePipe({
        fileIsRequired: true,
        validators: [
          // MaxFileSizeValidator treats the limit as exclusive.
          new MaxFileSizeValidator({
            maxSize: MAX_COVER_IMAGE_BYTES + 1,
            errorMessage: 'Cover image must be 3MB or smaller',
          }),
          new CoverImageValidator(),
        ],
      }),
    )
    file: Express.Multer.File,
  ) {
    return this.postsService.uploadCover(id, req.user.sub, file);
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: 'Remove the cover image from a post you authored' })
  @UseGuards(AuthGuard)
  @Delete(':id/cover')
  removeCover(
    @Request() req: { user: AccessTokenPayload },
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.postsService.removeCover(id, req.user.sub);
  }
}
