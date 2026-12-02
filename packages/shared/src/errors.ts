import type { NextFunction, Request, Response } from 'express';
import type { ApiResponse } from './types';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function createErrorHandler(serviceName: string) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const traceId = req.traceId || 'unknown';

    if (err instanceof AppError) {
      const payload: ApiResponse<null> = {
        success: false,
        data: null,
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
        meta: {
          traceId,
          timestamp: new Date().toISOString(),
          service: serviceName,
        },
      };
      res.status(err.statusCode).json(payload);
      return;
    }

    console.error(`[${serviceName}][${traceId}] Unhandled error:`, err);
    const payload: ApiResponse<null> = {
      success: false,
      data: null,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Đã xảy ra lỗi hệ thống nội bộ. Vui lòng thử lại sau.',
      },
      meta: {
        traceId,
        timestamp: new Date().toISOString(),
        service: serviceName,
      },
    };
    res.status(500).json(payload);
  };
}
