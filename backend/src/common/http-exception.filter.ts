import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from "@nestjs/common";
import { Response } from "express";

@Catch(HttpException)
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: HttpException, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const status = exception.getStatus();
    const res = exception.getResponse();

    let message: string;
    if (typeof res === "string") {
      message = res;
    } else if (typeof res === "object" && res !== null) {
      message = (res as any).message ?? (exception.message ?? "Unknown error");
    } else {
      message = exception.message ?? "Unknown error";
    }

    this.logger.warn(`[${status}] ${message}`);

    response.status(status).json({
      statusCode: status,
      error: exception.name.replace("Exception", ""),
      message,
      timestamp: new Date().toISOString(),
    });
  }
}
