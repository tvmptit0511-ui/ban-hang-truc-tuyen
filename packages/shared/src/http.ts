import crypto from 'crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import { AppError } from './errors';
import type { ApiResponse, AuthUser, UserRole } from './types';

export function sendSuccess<T>(
  res: Response,
  data: T,
  statusCode = 200,
  serviceName?: string,
  pagination?: ApiResponse<T>['meta']['pagination']
): void {
  const payload: ApiResponse<T> = {
    success: true,
    data,
    error: null,
    meta: {
      traceId: res.req.traceId || 'unknown',
      timestamp: new Date().toISOString(),
      ...(serviceName ? { service: serviceName } : {}),
      ...(pagination ? { pagination } : {}),
    },
  };
  res.status(statusCode).json(payload);
}

export function sendCreated<T>(res: Response, data: T, serviceName?: string): void {
  sendSuccess(res, data, 201, serviceName);
}

export function correlationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-correlation-id');
  const traceId = incoming && incoming.trim().length > 0 ? incoming.trim() : crypto.randomUUID();
  req.traceId = traceId;
  res.setHeader('X-Correlation-ID', traceId);
  next();
}

export function internalAuthMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const expected = process.env.INTERNAL_SERVICE_KEY || 'technova-internal-service-secret-2026';
  const provided = req.header('x-internal-service-key');
  if (!provided || provided !== expected) {
    next(new AppError(403, 'FORBIDDEN_INTERNAL_ACCESS', 'Không có quyền gọi API nội bộ giữa các dịch vụ.'));
    return;
  }
  next();
}

export function extractUserMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const userId = req.header('x-user-id');
  const userEmail = req.header('x-user-email');
  const userRole = req.header('x-user-role') as UserRole | undefined;
  const userName = req.header('x-user-name') || '';

  if (userId && userEmail && userRole) {
    req.user = {
      id: userId,
      email: userEmail,
      fullName: decodeURIComponent(userName),
      role: userRole,
    };
    next();
    return;
  }

  // Fallback: verify Bearer token directly when service is tested standalone (e.g. Swagger / Postman)
  const authHeader = req.header('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const secret = process.env.JWT_SECRET || 'technova-soa-super-secret-jwt-key-2026';
    try {
      const decoded = jwt.verify(token, secret) as AuthUser;
      if (decoded && decoded.id && decoded.role) {
        req.user = {
          id: decoded.id,
          email: decoded.email,
          fullName: decoded.fullName || '',
          role: decoded.role,
        };
      }
    } catch {
      // Let requireAuth handle missing/invalid token
    }
  }

  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(new AppError(401, 'UNAUTHORIZED', 'Vui lòng đăng nhập để thực hiện thao tác này.'));
    return;
  }
  next();
}

export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Vui lòng đăng nhập để tiếp tục.'));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.'));
      return;
    }
    next();
  };
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
