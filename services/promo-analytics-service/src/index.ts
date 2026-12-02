import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import nodemailer from 'nodemailer';
import {
  AppError,
  asyncHandler,
  callService,
  correlationMiddleware,
  createErrorHandler,
  extractUserMiddleware,
  getMysqlConfig,
  initMysqlPool,
  internalAuthMiddleware,
  requireAuth,
  requireRole,
  sendCreated,
  sendSuccess,
  withTransaction,
  type Pool,
  type ResultSetHeader,
  type RowDataPacket,
} from '@technova/shared';
import { initPromoDb } from './db';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const SERVICE_NAME = 'promo-analytics-service';
const PORT = Number(process.env.PROMO_SERVICE_PORT || 4006);
const ORDER_SERVICE_URL = process.env.ORDER_SERVICE_URL || 'http://localhost:4004';
const INVENTORY_SERVICE_URL = process.env.INVENTORY_SERVICE_URL || 'http://localhost:4003';

let pool: Pool;
const app = express();

app.use(express.json({ limit: '1mb' }));
app.use(correlationMiddleware);
app.use(extractUserMiddleware);

const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
const mailTransporter = smtpConfigured
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
  : null;

function computeVoucherDiscount(
  voucher: {
    code: string;
    discount_type: string;
    discount_value: string | number;
    max_discount: string | number | null;
    min_order_value: string | number;
    usage_limit: number;
    used_count: number;
    starts_at: Date | string;
    expires_at: Date | string;
    is_active: number | boolean;
  },
  subtotal: number
): number {
  const now = new Date();
  if (!voucher.is_active) {
    throw new AppError(400, 'VOUCHER_INACTIVE', `Mã giảm giá ${voucher.code} hiện đang tạm ngưng.`);
  }
  if (now < new Date(voucher.starts_at) || now > new Date(voucher.expires_at)) {
    throw new AppError(400, 'VOUCHER_EXPIRED', `Mã giảm giá ${voucher.code} chưa có hiệu lực hoặc đã hết hạn.`);
  }
  if (Number(voucher.used_count) >= Number(voucher.usage_limit)) {
    throw new AppError(409, 'VOUCHER_OUT_OF_QUOTA', `Mã giảm giá ${voucher.code} đã hết lượt sử dụng.`);
  }
  const minOrder = Number(voucher.min_order_value);
  if (subtotal < minOrder) {
    throw new AppError(
      400,
      'VOUCHER_MIN_ORDER_NOT_MET',
      `Mã ${voucher.code} chỉ áp dụng cho đơn hàng từ ${minOrder.toLocaleString('vi-VN')}đ.`
    );
  }

  let discount = 0;
  if (voucher.discount_type === 'PERCENT') {
    discount = Math.floor((subtotal * Number(voucher.discount_value)) / 100);
    if (voucher.max_discount !== null) {
      discount = Math.min(discount, Number(voucher.max_discount));
    }
  } else {
    discount = Number(voucher.discount_value);
  }
  return Math.min(discount, subtotal);
}

app.get(
  '/health',
  asyncHandler(async (_req, res) => {
    await pool.query('SELECT 1');
    sendSuccess(res, { service: SERVICE_NAME, status: 'UP', database: 'CONNECTED (MySQL)' }, 200, SERVICE_NAME);
  })
);

app.get(
  '/api/vouchers/public',
  asyncHandler(async (_req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, code, title, discount_type, discount_value, max_discount, min_order_value, usage_limit, used_count, expires_at
       FROM vouchers
       WHERE is_active = 1 AND expires_at > NOW() AND used_count < usage_limit
       ORDER BY min_order_value ASC`
    );
    sendSuccess(
      res,
      rows.map((v) => ({
        id: v.id,
        code: v.code,
        title: v.title,
        discountType: v.discount_type,
        discountValue: Number(v.discount_value),
        maxDiscount: v.max_discount ? Number(v.max_discount) : null,
        minOrderValue: Number(v.min_order_value),
        remainingUses: Math.max(0, Number(v.usage_limit) - Number(v.used_count)),
        expiresAt: v.expires_at,
      })),
      200,
      SERVICE_NAME
    );
  })
);

app.post(
  '/api/vouchers/check',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { code, subtotal } = req.body as { code?: string; subtotal?: number };
    if (!code || subtotal === undefined || subtotal < 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Cần mã giảm giá và tạm tính đơn hàng.');
    }
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM vouchers WHERE code = ?', [code.trim().toUpperCase()]);
    if (rows.length === 0) {
      throw new AppError(404, 'VOUCHER_NOT_FOUND', `Mã giảm giá "${code.trim().toUpperCase()}" không tồn tại.`);
    }
    const v = rows[0] as Parameters<typeof computeVoucherDiscount>[0];
    const discountAmount = computeVoucherDiscount(v, Number(subtotal));
    sendSuccess(
      res,
      {
        valid: true,
        code: v.code,
        title: rows[0].title,
        discountAmount,
        finalSubtotal: Math.max(0, Number(subtotal) - discountAmount),
      },
      200,
      SERVICE_NAME
    );
  })
);

app.get(
  '/api/admin/vouchers',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (_req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM vouchers ORDER BY created_at DESC');
    sendSuccess(
      res,
      rows.map((v) => ({
        id: v.id,
        code: v.code,
        title: v.title,
        discountType: v.discount_type,
        discountValue: Number(v.discount_value),
        maxDiscount: v.max_discount ? Number(v.max_discount) : null,
        minOrderValue: Number(v.min_order_value),
        usageLimit: Number(v.usage_limit),
        usedCount: Number(v.used_count),
        startsAt: v.starts_at,
        expiresAt: v.expires_at,
        isActive: Boolean(v.is_active),
      })),
      200,
      SERVICE_NAME
    );
  })
);

app.post(
  '/api/admin/vouchers',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const { code, title, discountType, discountValue, maxDiscount, minOrderValue = 0, usageLimit = 100, expiresAt } =
      req.body as {
        code?: string;
        title?: string;
        discountType?: 'PERCENT' | 'FIXED';
        discountValue?: number;
        maxDiscount?: number | null;
        minOrderValue?: number;
        usageLimit?: number;
        expiresAt?: string;
      };
    if (!code || !title || !discountType || !discountValue) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu thông tin bắt buộc để tạo mã giảm giá.');
    }

    const id = crypto.randomUUID();
    const expDate = expiresAt ? new Date(expiresAt) : new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    await pool.query(
      `INSERT INTO vouchers (id, code, title, discount_type, discount_value, max_discount, min_order_value, usage_limit, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        code.trim().toUpperCase(),
        title.trim(),
        discountType,
        Math.round(Number(discountValue)),
        maxDiscount ? Math.round(Number(maxDiscount)) : null,
        Math.round(Number(minOrderValue)),
        Number(usageLimit),
        expDate,
      ]
    );
    sendCreated(res, { id, code: code.trim().toUpperCase(), title: title.trim() }, SERVICE_NAME);
  })
);

app.patch(
  '/api/admin/vouchers/:id/toggle',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const [result] = await pool.query<ResultSetHeader>(
      'UPDATE vouchers SET is_active = IF(is_active = 1, 0, 1) WHERE id = ?',
      [req.params.id]
    );
    if (result.affectedRows === 0) {
      throw new AppError(404, 'VOUCHER_NOT_FOUND', 'Không tìm thấy mã giảm giá.');
    }
    const [rows] = await pool.query<RowDataPacket[]>('SELECT id, code, is_active FROM vouchers WHERE id = ?', [req.params.id]);
    sendSuccess(res, { id: rows[0].id, code: rows[0].code, isActive: Boolean(rows[0].is_active) }, 200, SERVICE_NAME);
  })
);

// ===================== INTERNAL VOUCHER SAGA =====================

app.post(
  '/internal/vouchers/reserve',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { code, userId, orderRef, subtotal } = req.body as {
      code?: string;
      userId?: string;
      orderRef?: string;
      subtotal?: number;
    };
    if (!code || !userId || !orderRef || subtotal === undefined) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu thông tin giữ mã giảm giá.');
    }

    const reserved = await withTransaction(pool, async (conn) => {
      const [vRows] = await conn.query<RowDataPacket[]>('SELECT * FROM vouchers WHERE code = ? FOR UPDATE', [
        code.trim().toUpperCase(),
      ]);
      if (vRows.length === 0) {
        throw new AppError(404, 'VOUCHER_NOT_FOUND', `Mã giảm giá ${code} không tồn tại.`);
      }
      const v = vRows[0] as Parameters<typeof computeVoucherDiscount>[0] & { id: string };
      const discountAmount = computeVoucherDiscount(v, Number(subtotal));

      await conn.query('UPDATE vouchers SET used_count = used_count + 1 WHERE id = ?', [v.id]);
      const reservationId = crypto.randomUUID();
      await conn.query(
        `INSERT INTO voucher_usages (id, voucher_id, voucher_code, user_id, order_ref, discount_amount, status)
         VALUES (?, ?, ?, ?, ?, ?, 'RESERVED')`,
        [reservationId, v.id, v.code, userId, orderRef, discountAmount]
      );
      return { reservationId, code: v.code, discountAmount, status: 'RESERVED' };
    });

    sendCreated(res, reserved, SERVICE_NAME);
  })
);

app.post(
  '/internal/vouchers/commit',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { reservationId } = req.body as { reservationId?: string };
    await pool.query(`UPDATE voucher_usages SET status = 'COMMITTED' WHERE id = ? AND status = 'RESERVED'`, [reservationId]);
    sendSuccess(res, { reservationId, status: 'COMMITTED' }, 200, SERVICE_NAME);
  })
);

app.post(
  '/internal/vouchers/release',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { reservationId } = req.body as { reservationId?: string };
    if (!reservationId) {
      sendSuccess(res, { released: false }, 200, SERVICE_NAME);
      return;
    }

    await withTransaction(pool, async (conn) => {
      const [uRows] = await conn.query<RowDataPacket[]>('SELECT * FROM voucher_usages WHERE id = ? FOR UPDATE', [reservationId]);
      if (uRows.length === 0 || uRows[0].status === 'RELEASED') return;
      const u = uRows[0];
      await conn.query('UPDATE vouchers SET used_count = GREATEST(0, used_count - 1) WHERE id = ?', [u.voucher_id]);
      await conn.query(`UPDATE voucher_usages SET status = 'RELEASED' WHERE id = ?`, [reservationId]);
    });

    sendSuccess(res, { reservationId, status: 'RELEASED' }, 200, SERVICE_NAME);
  })
);

// ===================== NOTIFICATIONS =====================

app.get(
  '/api/notifications',
  requireAuth,
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT id, type, title, message, is_read, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30',
      [req.user!.id]
    );
    sendSuccess(
      res,
      rows.map((r) => ({
        id: r.id,
        type: r.type,
        title: r.title,
        message: r.message,
        isRead: Boolean(r.is_read),
        createdAt: r.created_at,
      })),
      200,
      SERVICE_NAME
    );
  })
);

app.patch(
  '/api/notifications/:id/read',
  requireAuth,
  asyncHandler(async (req, res) => {
    await pool.query('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [req.params.id, req.user!.id]);
    sendSuccess(res, { id: req.params.id, isRead: true }, 200, SERVICE_NAME);
  })
);

app.post(
  '/internal/notifications/send',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { userId, email, type, title, message } = req.body as {
      userId?: string;
      email?: string;
      type?: string;
      title?: string;
      message?: string;
    };
    if (!userId || !title || !message) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu userId, title hoặc message cho thông báo.');
    }

    const id = crypto.randomUUID();
    await pool.query(`INSERT INTO notifications (id, user_id, type, title, message) VALUES (?, ?, ?, ?, ?)`, [
      id,
      userId,
      type || 'SYSTEM',
      title,
      message,
    ]);

    if (email) {
      if (mailTransporter) {
        mailTransporter
          .sendMail({
            from: process.env.SMTP_FROM || 'TechNova Store <no-reply@technova.vn>',
            to: email,
            subject: `[TechNova] ${title}`,
            text: message,
          })
          .catch((err) => console.warn('[promo-analytics-service] SMTP warning:', (err as Error).message));
      } else {
        console.log(`[promo-analytics-service][EMAIL PREVIEW] To: ${email} | Subject: ${title}`);
      }
    }

    sendCreated(res, { id, delivered: true }, SERVICE_NAME);
  })
);

// ===================== ANALYTICS & REVENUE CSV =====================

interface OrderStatsPayload {
  summary: {
    totalOrders: number;
    confirmedOrders: number;
    cancelledOrders: number;
    paidRevenue: number;
    grossRevenue: number;
    avgOrderValue: number;
  };
  dailyRevenue: Array<{ date: string; orders: number; revenue: number }>;
  topProducts: Array<{ productId: string; productName: string; skuCode: string; totalSold: number; totalRevenue: number }>;
  ordersByStatus: Array<{ status: string; count: number }>;
}

app.get(
  '/api/admin/analytics/revenue',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days || 14)));

    const [orderStats, lowStockList, [voucherRows]] = await Promise.all([
      callService<OrderStatsPayload>(ORDER_SERVICE_URL, `/internal/orders/stats?days=${days}`, { traceId: req.traceId }),
      callService<Array<{ skuCode: string; productName: string; availableQty: number; lowStockThreshold: number }>>(
        INVENTORY_SERVICE_URL,
        '/api/admin/inventory/low-stock',
        {
          traceId: req.traceId,
          headers: {
            'x-user-id': req.user!.id,
            'x-user-email': req.user!.email,
            'x-user-role': req.user!.role,
          },
        }
      ).catch(() => []),
      pool.query<RowDataPacket[]>(
        'SELECT COUNT(*) AS active_vouchers, COALESCE(SUM(used_count), 0) AS total_voucher_uses FROM vouchers WHERE is_active = 1'
      ),
    ]);

    sendSuccess(
      res,
      {
        ...orderStats,
        lowStockCount: lowStockList.length,
        lowStockItems: lowStockList,
        vouchers: {
          activeVouchers: Number(voucherRows[0].active_vouchers || 0),
          totalUses: Number(voucherRows[0].total_voucher_uses || 0),
        },
      },
      200,
      SERVICE_NAME
    );
  })
);

app.get(
  '/api/admin/analytics/export',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days || 30)));
    const stats = await callService<OrderStatsPayload>(ORDER_SERVICE_URL, `/internal/orders/stats?days=${days}`, {
      traceId: req.traceId,
    });

    const lines = [
      'Ngay,So don hang,Doanh thu (VND)',
      ...stats.dailyRevenue.map((d) => `${d.date},${d.orders},${d.revenue}`),
      '',
      'Top San Pham,Ma SKU,So luong da ban,Doanh thu (VND)',
      ...stats.topProducts.map((p) => `"${p.productName.replace(/"/g, '""')}",${p.skuCode},${p.totalSold},${p.totalRevenue}`),
    ];

    const csv = '\uFEFF' + lines.join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="technova-revenue-report-${days}d.csv"`);
    res.send(csv);
  })
);

app.use(createErrorHandler(SERVICE_NAME));

async function bootstrap() {
  pool = await initMysqlPool(getMysqlConfig('promo_notify_db'), SERVICE_NAME);
  await initPromoDb(pool);
  app.listen(PORT, () => {
    console.log(`[${SERVICE_NAME}] Listening on http://localhost:${PORT} (MySQL: promo_notify_db)`);
  });
}

bootstrap().catch((err) => {
  console.error(`[${SERVICE_NAME}] Fatal startup error:`, err);
  process.exit(1);
});
