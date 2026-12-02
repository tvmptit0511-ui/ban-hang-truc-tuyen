import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { createProxyMiddleware } from 'http-proxy-middleware';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yamljs';
import {
  AppError,
  correlationMiddleware,
  createErrorHandler,
  sendSuccess,
  type AuthUser,
} from '@technova/shared';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const SERVICE_NAME = 'api-gateway';
const PORT = Number(process.env.PORT || process.env.GATEWAY_PORT || 8000);
const JWT_SECRET = process.env.JWT_SECRET || 'technova-soa-super-secret-jwt-key-2026';

const SERVICES = {
  auth: process.env.AUTH_SERVICE_URL || 'http://localhost:4001',
  product: process.env.PRODUCT_SERVICE_URL || 'http://localhost:4002',
  inventory: process.env.INVENTORY_SERVICE_URL || 'http://localhost:4003',
  order: process.env.ORDER_SERVICE_URL || 'http://localhost:4004',
  payment: process.env.PAYMENT_SERVICE_URL || 'http://localhost:4005',
  promo: process.env.PROMO_SERVICE_URL || 'http://localhost:4006',
};

const app = express();

app.use(helmet({ contentSecurityPolicy: false }));
app.use(
  cors({
    origin: true,
    credentials: true,
  })
);
app.use(correlationMiddleware);
app.use(morgan(':method :url :status :response-time ms - trace=:res[x-correlation-id]'));

const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    data: null,
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Quá nhiều yêu cầu trong một phút. Vui lòng thử lại sau.',
    },
  },
});
app.use('/api', limiter as unknown as express.RequestHandler);

// Block any external call to /internal/*
app.use('/internal', (_req, _res, next) => {
  next(new AppError(403, 'FORBIDDEN_INTERNAL_ROUTE', 'Đường dẫn nội bộ không được phép truy cập qua API Gateway.'));
});

// Swagger OpenAPI docs
const openapiCandidates = [
  path.resolve(__dirname, '../../docs/openapi.yaml'),
  path.resolve(process.cwd(), 'docs/openapi.yaml'),
  '/app/docs/openapi.yaml',
];
const openapiPath = openapiCandidates.find((p) => fs.existsSync(p));
if (openapiPath) {
  const swaggerDoc = YAML.load(openapiPath);
  app.use(
    '/docs',
    swaggerUi.serve as unknown as express.RequestHandler[],
    swaggerUi.setup(swaggerDoc, { customSiteTitle: 'TechNova SOA API Docs' }) as unknown as express.RequestHandler
  );
  app.get('/docs/openapi.yaml', (_req, res) => res.sendFile(openapiPath));
}

// Health check of Gateway itself
app.get('/health', (_req, res) => {
  sendSuccess(
    res,
    {
      service: SERVICE_NAME,
      status: 'UP',
      uptimeSec: Math.round(process.uptime()),
      routes: SERVICES,
    },
    200,
    SERVICE_NAME
  );
});

// Aggregated health check across all 6 SOA services
app.get('/health/services', async (req, res) => {
  const entries = Object.entries(SERVICES);
  const results = await Promise.all(
    entries.map(async ([name, baseUrl]) => {
      const started = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        const resp = await fetch(`${baseUrl}/health`, {
          headers: { 'X-Correlation-ID': req.traceId || '' },
          signal: controller.signal,
        });
        const latencyMs = Date.now() - started;
        const json = (await resp.json().catch(() => null)) as { data?: { database?: string } } | null;
        return {
          name,
          url: baseUrl,
          status: resp.ok ? 'UP' : 'DEGRADED',
          database: json?.data?.database || (resp.ok ? 'CONNECTED' : 'UNKNOWN'),
          latencyMs,
        };
      } catch (err) {
        return {
          name,
          url: baseUrl,
          status: 'DOWN',
          database: 'DISCONNECTED',
          latencyMs: Date.now() - started,
          error: (err as Error).message,
        };
      } finally {
        clearTimeout(timer);
      }
    })
  );

  const allUp = results.every((r) => r.status === 'UP');
  sendSuccess(
    res,
    {
      gateway: 'UP',
      overallStatus: allUp ? 'HEALTHY' : 'DEGRADED',
      services: results,
    },
    200,
    SERVICE_NAME
  );
});

// Central JWT authentication & header forwarding middleware
function isPublicRoute(method: string, reqPath: string): boolean {
  if (reqPath.startsWith('/api/auth/register') || reqPath.startsWith('/api/auth/login') || reqPath.startsWith('/api/auth/refresh')) {
    return true;
  }
  if (method === 'GET' && (reqPath.startsWith('/api/categories') || reqPath.startsWith('/api/products'))) {
    return true;
  }
  if ((method === 'GET' || method === 'POST') && (reqPath.startsWith('/api/inventory/') || reqPath === '/api/inventory/batch')) {
    return true;
  }
  if (reqPath.startsWith('/api/payments/webhook') || reqPath.startsWith('/api/payments/sandbox') || reqPath.startsWith('/api/payments/vnpay-return')) {
    return true;
  }
  if (method === 'GET' && reqPath === '/api/vouchers/public') {
    return true;
  }
  return false;
}

app.use('/api', (req: Request, _res: Response, next: NextFunction) => {
  // Strip any spoofed user context headers from client
  delete req.headers['x-user-id'];
  delete req.headers['x-user-email'];
  delete req.headers['x-user-role'];
  delete req.headers['x-user-name'];

  const fullPath = req.originalUrl.split('?')[0];
  const authHeader = req.header('authorization');

  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    try {
      const decoded = jwt.verify(token, JWT_SECRET) as AuthUser;
      req.user = decoded;
      req.headers['x-user-id'] = decoded.id;
      req.headers['x-user-email'] = decoded.email;
      req.headers['x-user-role'] = decoded.role;
      req.headers['x-user-name'] = encodeURIComponent(decoded.fullName || '');
    } catch {
      if (!isPublicRoute(req.method, fullPath)) {
        next(new AppError(401, 'TOKEN_INVALID', 'Phiên đăng nhập đã hết hạn hoặc token không hợp lệ.'));
        return;
      }
    }
  } else if (!isPublicRoute(req.method, fullPath)) {
    next(new AppError(401, 'UNAUTHORIZED', 'Vui lòng đăng nhập để truy cập tài nguyên này.'));
    return;
  }

  // Enforce RBAC for Admin routes at the edge
  if (fullPath.startsWith('/api/admin')) {
    if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'STAFF')) {
      next(new AppError(403, 'FORBIDDEN_ADMIN_ONLY', 'Khu vực quản trị chỉ dành cho Admin hoặc Staff.'));
      return;
    }
  }

  next();
});

function mountProxy(paths: string[], target: string, serviceLabel: string) {
  const mw = createProxyMiddleware(paths, {
    target,
    changeOrigin: true,
    proxyTimeout: 15000,
    timeout: 15000,
    onProxyReq: (proxyReq, req) => {
      const expressReq = req as unknown as Request;
      if (expressReq.traceId) {
        proxyReq.setHeader('X-Correlation-ID', expressReq.traceId);
      }
    },
    onError: (err, req, res) => {
      const expressReq = req as unknown as Request;
      const expressRes = res as unknown as Response;
      console.error(`[gateway][${expressReq.traceId}] Proxy error -> ${serviceLabel}:`, err.message);
      if (!expressRes.headersSent) {
        expressRes.status(503).json({
          success: false,
          data: null,
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: `Dịch vụ ${serviceLabel} hiện không khả dụng.`,
          },
          meta: {
            traceId: expressReq.traceId || 'unknown',
            timestamp: new Date().toISOString(),
            service: SERVICE_NAME,
          },
        });
      }
    },
  });
  app.use(mw as unknown as express.RequestHandler);
}

// Route table to 6 independent SOA services (order matters for /api/admin/* prefixes)
mountProxy(['/api/auth', '/api/users', '/api/admin/users'], SERVICES.auth, 'auth-service');
mountProxy(['/api/categories', '/api/products', '/api/admin/categories', '/api/admin/products'], SERVICES.product, 'product-service');
mountProxy(['/api/inventory', '/api/admin/inventory'], SERVICES.inventory, 'inventory-service');
mountProxy(['/api/cart', '/api/orders', '/api/admin/orders'], SERVICES.order, 'order-service');
mountProxy(['/api/payments', '/api/admin/payments'], SERVICES.payment, 'payment-service');
mountProxy(['/api/vouchers', '/api/notifications', '/api/admin/vouchers', '/api/admin/analytics'], SERVICES.promo, 'promo-analytics-service');

// Serve built React frontend in single-container cloud deployments (e.g. Render)
const frontendDistCandidates = [
  path.resolve(__dirname, '../../frontend/dist'),
  path.resolve(process.cwd(), 'frontend/dist'),
  '/app/frontend/dist',
];
const frontendDistDir = frontendDistCandidates.find((p) => fs.existsSync(path.join(p, 'index.html')));
if (frontendDistDir) {
  app.use(express.static(frontendDistDir));
  app.get('*', (req, res, next) => {
    if (
      req.path.startsWith('/api') ||
      req.path.startsWith('/internal') ||
      req.path.startsWith('/health') ||
      req.path.startsWith('/docs')
    ) {
      next();
      return;
    }
    res.sendFile(path.join(frontendDistDir, 'index.html'));
  });
}

app.use((_req, _res, next) => {
  next(new AppError(404, 'ROUTE_NOT_FOUND', 'Không tìm thấy endpoint yêu cầu trên API Gateway.'));
});

app.use(createErrorHandler(SERVICE_NAME));

app.listen(PORT, () => {
  console.log(`[${SERVICE_NAME}] Listening on http://localhost:${PORT}`);
  console.log(`[${SERVICE_NAME}] Swagger UI available at http://localhost:${PORT}/docs`);
});
