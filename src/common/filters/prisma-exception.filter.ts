import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

type ErrorBody = {
  statusCode: number;
  message: string;
  error: string;
};

type HttpResponse = {
  status(code: number): { json(body: ErrorBody): void };
};

const PRISMA_ERROR_RESPONSES: Record<string, ErrorBody> = {
  P2002: {
    statusCode: HttpStatus.CONFLICT,
    message: 'Unique constraint failed',
    error: 'Conflict',
  },
  P2025: {
    statusCode: HttpStatus.NOT_FOUND,
    message: 'Record not found',
    error: 'Not Found',
  },
  P2003: {
    statusCode: HttpStatus.BAD_REQUEST,
    message: 'Foreign key constraint failed',
    error: 'Bad Request',
  },
};

@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  catch(exception: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<HttpResponse>();
    const body = PRISMA_ERROR_RESPONSES[exception.code] ?? {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
      error: 'Internal Server Error',
    };
    response.status(body.statusCode).json(body);
  }
}
