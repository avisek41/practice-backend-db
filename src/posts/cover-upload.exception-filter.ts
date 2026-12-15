import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  PayloadTooLargeException,
} from '@nestjs/common';

type HttpResponse = {
  status(code: number): { json(body: unknown): void };
};

@Catch(PayloadTooLargeException)
export class CoverUploadExceptionFilter implements ExceptionFilter {
  catch(_exception: PayloadTooLargeException, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<HttpResponse>();
    response.status(HttpStatus.BAD_REQUEST).json({
      statusCode: HttpStatus.BAD_REQUEST,
      message: 'Cover image must be 3MB or smaller',
      error: 'Bad Request',
    });
  }
}
