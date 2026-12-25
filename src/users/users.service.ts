import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from '../auth/auth.service.js';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto.js';
import {
  clampLimit,
  clampPage,
  paginationMeta,
} from '../common/utils/pagination.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateUserDto } from './dto/create-user.dto.js';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  async create(data: CreateUserDto) {
    if (data.password !== data.confirmPassword) {
      throw new BadRequestException('Passwords do not match!');
    }

    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(data.password, saltRounds);

    const user = await this.prisma.user.create({
      data: {
        email: data.email,
        password: hashedPassword,
      },
    });

    const tokens = await this.authService.issueTokenPair(user);

    return {
      message: 'User successfully created!',
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  async findAll(query: PaginationQueryDto) {
    const page = clampPage(query.page);
    const limit = clampLimit(query.limit);

    const [data, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          email: true,
          createdAt: true,
          posts: {
            where: { published: true },
          },
        },
      }),
      this.prisma.user.count(),
    ]);

    return {
      data,
      meta: paginationMeta(total, page, limit),
    };
  }

  async findMe(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        createdAt: true,
      },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }
}
