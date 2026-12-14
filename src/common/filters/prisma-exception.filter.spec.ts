import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaExceptionFilter } from './prisma-exception.filter.js';

function prismaError(code: string) {
  return new Prisma.PrismaClientKnownRequestError('db error', {
    code,
    clientVersion: 'test',
  });
}

function captureResponse() {
  const body: unknown[] = [];
  let statusCode = 0;
  const response = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body.push(payload);
    },
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
  return {
    host,
    statusCode: () => statusCode,
    body: () => body[0],
  };
}

describe('PrismaExceptionFilter', () => {
  const filter = new PrismaExceptionFilter();

  it.each([
    ['P2002', HttpStatus.CONFLICT, 'Conflict', 'Unique constraint failed'],
    ['P2025', HttpStatus.NOT_FOUND, 'Not Found', 'Record not found'],
    [
      'P2003',
      HttpStatus.BAD_REQUEST,
      'Bad Request',
      'Foreign key constraint failed',
    ],
  ])('maps %s to %s', (code, status, error, message) => {
    const captured = captureResponse();
    filter.catch(prismaError(code), captured.host);

    expect(captured.statusCode()).toBe(status);
    expect(captured.body()).toEqual({
      statusCode: status,
      message,
      error,
    });
  });

  it('leaves other Prisma codes as 500', () => {
    const captured = captureResponse();
    filter.catch(prismaError('P2021'), captured.host);

    expect(captured.statusCode()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(captured.body()).toEqual({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
      error: 'Internal Server Error',
    });
  });
});
