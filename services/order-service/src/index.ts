import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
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
  safeParseJson,
  sendCreated,
  sendSuccess,
  withTransaction,
  type OrderStatus,
  type PaymentMethod,
  type Pool,
  type ResultSetHeader,
  type RowDataPacket,
} from '@technova/shared';
import { initOrderDb } from './db';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const SERVICE_NAME = 'order-service';
const PORT = Number(process.env.ORDER_SERVICE_PORT || 4004);
const PRODUCT_SERVICE_URL = process.env.PRODUCT_SERVICE_URL || 'http://localhost:4002';
const INVENTORY_SERVICE_URL = process.env.INVENTORY_SERVICE_URL || 'http://localhost:4003';
const PAYMENT_SERVICE_URL = process.env.PAYMENT_SERVICE_URL || 'http://localhost:4005';
const PROMO_SERVICE_URL = process.env.PROMO_SERVICE_URL || 'http://localhost:4006';

let pool: Pool;
const app = express();

app.use(express.json({ limit: '1mb' }));
app.use(correlationMiddleware);
app.use(extractUserMiddleware);

interface ValidatedProductItem {
  productId: string;
  skuId: string;
  skuCode: string;
  productName: string;
  variantName: string;
  thumbnailUrl: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

function generateOrderCode(): string {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `TN-${ymd}-${crypto.randomInt(1000, 9999)}`;
}

function formatOrderRow(row: Record<string, unknown>, items: unknown[] = [], history: unknown[] = []) {
  return {
    id: row.id,
    orderCode: row.order_code,
    userId: row.user_id,
    customerEmail: row.customer_email,
    customerName: row.customer_name,
    shippingAddress: safeParseJson(row.shipping_address, {}),
    status: row.status,
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    paymentId: row.payment_id,
    subtotal: Number(row.subtotal),
    shippingFee: Number(row.shipping_fee),
    discountAmount: Number(row.discount_amount),
    totalAmount: Number(row.total_amount),
    voucherCode: row.voucher_code,
    note: row.note,
    cancelReason: row.cancel_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items,
    history,
  };
}

app.get(
  '/health',
  asyncHandler(async (_req, res) => {
    await pool.query('SELECT 1');
    sendSuccess(res, { service: SERVICE_NAME, status: 'UP', database: 'CONNECTED (MySQL)' }, 200, SERVICE_NAME);
  })
);

// ===================== CART ENDPOINTS =====================

app.get(
  '/api/cart',
  requireAuth,
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT sku_id, quantity, updated_at FROM cart_items WHERE user_id = ? ORDER BY created_at ASC',
      [req.user!.id]
    );
    if (rows.length === 0) {
      sendSuccess(res, { items: [], subtotal: 0, itemCount: 0 }, 200, SERVICE_NAME);
      return;
    }

    const reqItems = rows.map((r) => ({ skuId: r.sku_id as string, quantity: Number(r.quantity) }));
    const [validated, stockMap] = await Promise.all([
      callService<{ items: ValidatedProductItem[] }>(PRODUCT_SERVICE_URL, '/internal/products/validate-items', {
        method: 'POST',
        traceId: req.traceId,
        body: { items: reqItems },
      }),
      callService<Record<string, { availableQty: number; inStock: boolean }>>(
        INVENTORY_SERVICE_URL,
        '/api/inventory/batch',
        {
          method: 'POST',
          traceId: req.traceId,
          body: { skuIds: reqItems.map((i) => i.skuId) },
        }
      ).catch(() => ({} as Record<string, { availableQty: number; inStock: boolean }>)),
    ]);

    const enriched = validated.items.map((item) => ({
      ...item,
      availableStock: stockMap[item.skuId]?.availableQty ?? 0,
    }));
    const subtotal = enriched.reduce((sum, i) => sum + i.lineTotal, 0);
    const itemCount = enriched.reduce((sum, i) => sum + i.quantity, 0);
    sendSuccess(res, { items: enriched, subtotal, itemCount }, 200, SERVICE_NAME);
  })
);

app.post(
  '/api/cart/items',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { skuId, quantity = 1 } = req.body as { skuId?: string; quantity?: number };
    if (!skuId || !Number.isInteger(quantity) || quantity <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Cần cung cấp skuId và số lượng nguyên dương.');
    }

    await callService(PRODUCT_SERVICE_URL, '/internal/products/validate-items', {
      method: 'POST',
      traceId: req.traceId,
      body: { items: [{ skuId, quantity }] },
    });

    await pool.query(
      `INSERT INTO cart_items (id, user_id, sku_id, quantity)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE quantity = quantity + VALUES(quantity), updated_at = CURRENT_TIMESTAMP`,
      [crypto.randomUUID(), req.user!.id, skuId, quantity]
    );
    sendCreated(res, { skuId, addedQuantity: quantity }, SERVICE_NAME);
  })
);

app.put(
  '/api/cart/items/:skuId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { quantity } = req.body as { quantity?: number };
    if (typeof quantity !== 'number' || !Number.isInteger(quantity)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Số lượng phải là số nguyên.');
    }
    if (quantity <= 0) {
      await pool.query('DELETE FROM cart_items WHERE user_id = ? AND sku_id = ?', [req.user!.id, req.params.skuId]);
      sendSuccess(res, { removed: true, skuId: req.params.skuId }, 200, SERVICE_NAME);
      return;
    }
    const [result] = await pool.query<ResultSetHeader>(
      'UPDATE cart_items SET quantity = ? WHERE user_id = ? AND sku_id = ?',
      [quantity, req.user!.id, req.params.skuId]
    );
    if (result.affectedRows === 0) {
      throw new AppError(404, 'CART_ITEM_NOT_FOUND', 'Sản phẩm không có trong giỏ hàng.');
    }
    sendSuccess(res, { skuId: req.params.skuId, quantity }, 200, SERVICE_NAME);
  })
);

app.delete(
  '/api/cart/items/:skuId',
  requireAuth,
  asyncHandler(async (req, res) => {
    await pool.query('DELETE FROM cart_items WHERE user_id = ? AND sku_id = ?', [req.user!.id, req.params.skuId]);
    sendSuccess(res, { removed: true, skuId: req.params.skuId }, 200, SERVICE_NAME);
  })
);

app.delete(
  '/api/cart',
  requireAuth,
  asyncHandler(async (req, res) => {
    await pool.query('DELETE FROM cart_items WHERE user_id = ?', [req.user!.id]);
    sendSuccess(res, { cleared: true }, 200, SERVICE_NAME);
  })
);

// ===================== CORE SOA CHECKOUT ORCHESTRATION =====================

app.post(
  '/api/orders',
  requireAuth,
  asyncHandler(async (req, res) => {
    const idempotencyKey = req.header('idempotency-key')?.trim();
    if (idempotencyKey) {
      const [cached] = await pool.query<RowDataPacket[]>(
        'SELECT response_payload FROM idempotency_keys WHERE idem_key = ? AND user_id = ?',
        [idempotencyKey, req.user!.id]
      );
      if (cached.length > 0) {
        sendSuccess(res, safeParseJson(cached[0].response_payload, {}), 200, SERVICE_NAME);
        return;
      }
    }

    const {
      shippingAddress,
      paymentMethod = 'SANDBOX_MOCK',
      voucherCode,
      note,
      items: bodyItems,
    } = req.body as {
      shippingAddress?: {
        recipientName: string;
        phone: string;
        province: string;
        district: string;
        ward: string;
        streetAddress: string;
      };
      paymentMethod?: PaymentMethod;
      voucherCode?: string;
      note?: string;
      items?: Array<{ skuId: string; quantity: number }>;
    };

    if (!shippingAddress || !shippingAddress.recipientName || !shippingAddress.phone || !shippingAddress.streetAddress) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Vui lòng cung cấp đầy đủ thông tin người nhận và địa chỉ giao hàng.');
    }
    if (!['COD', 'SANDBOX_MOCK', 'SANDBOX_VNPAY'].includes(paymentMethod)) {
      throw new AppError(400, 'INVALID_PAYMENT_METHOD', 'Phương thức thanh toán không hợp lệ.');
    }

    let requestedItems = bodyItems;
    let usedCart = false;
    if (!requestedItems || requestedItems.length === 0) {
      const [cartRows] = await pool.query<RowDataPacket[]>('SELECT sku_id, quantity FROM cart_items WHERE user_id = ?', [
        req.user!.id,
      ]);
      if (cartRows.length === 0) {
        throw new AppError(400, 'EMPTY_CART', 'Giỏ hàng của bạn đang trống.');
      }
      requestedItems = cartRows.map((r) => ({ skuId: r.sku_id as string, quantity: Number(r.quantity) }));
      usedCart = true;
    }

    const orderCode = generateOrderCode();

    // STEP 1: Validate SKUs & authoritative prices from Product Service
    const { items: validatedItems } = await callService<{ items: ValidatedProductItem[] }>(
      PRODUCT_SERVICE_URL,
      '/internal/products/validate-items',
      { method: 'POST', traceId: req.traceId, body: { items: requestedItems } }
    );

    const subtotal = validatedItems.reduce((sum, i) => sum + i.lineTotal, 0);
    const shippingFee = subtotal >= 2000000 ? 0 : 30000;

    // STEP 2: Optional Voucher Reserve via Promotion Service
    let discountAmount = 0;
    let voucherReservationId: string | null = null;
    const normalizedVoucher = voucherCode?.trim().toUpperCase() || null;

    if (normalizedVoucher) {
      const voucherRes = await callService<{ reservationId: string; discountAmount: number }>(
        PROMO_SERVICE_URL,
        '/internal/vouchers/reserve',
        {
          method: 'POST',
          traceId: req.traceId,
          body: { code: normalizedVoucher, userId: req.user!.id, orderRef: orderCode, subtotal },
        }
      );
      discountAmount = voucherRes.discountAmount;
      voucherReservationId = voucherRes.reservationId;
    }

    const totalAmount = Math.max(0, subtotal + shippingFee - discountAmount);

    // STEP 3: Atomic Inventory Reserve
    let inventoryReservationId: string;
    try {
      const invRes = await callService<{ reservationId: string }>(
        INVENTORY_SERVICE_URL,
        '/internal/inventory/reserve',
        {
          method: 'POST',
          traceId: req.traceId,
          body: { orderRef: orderCode, items: validatedItems.map((i) => ({ skuId: i.skuId, quantity: i.quantity })), ttlMinutes: 15 },
        }
      );
      inventoryReservationId = invRes.reservationId;
    } catch (err) {
      if (voucherReservationId) {
        await callService(PROMO_SERVICE_URL, '/internal/vouchers/release', {
          method: 'POST',
          traceId: req.traceId,
          body: { reservationId: voucherReservationId },
        }).catch(() => undefined);
      }
      throw err;
    }

    // STEP 4: Persist Order in order_db
    const orderId = crypto.randomUUID();
    const initialStatus: OrderStatus = paymentMethod === 'COD' ? 'CONFIRMED' : 'PENDING_PAYMENT';
    try {
      await withTransaction(pool, async (conn) => {
        await conn.query(
          `INSERT INTO orders (
             id, order_code, user_id, customer_email, customer_name, shipping_address,
             status, payment_method, payment_status,
             subtotal, shipping_fee, discount_amount, total_amount,
             voucher_code, voucher_reservation_id, inventory_reservation_id, note
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            orderId,
            orderCode,
            req.user!.id,
            req.user!.email,
            req.user!.fullName,
            JSON.stringify(shippingAddress),
            initialStatus,
            paymentMethod,
            subtotal,
            shippingFee,
            discountAmount,
            totalAmount,
            normalizedVoucher,
            voucherReservationId,
            inventoryReservationId,
            note?.trim() || null,
          ]
        );

        for (const item of validatedItems) {
          await conn.query(
            `INSERT INTO order_items (id, order_id, product_id, sku_id, sku_code, product_name, variant_name, thumbnail_url, unit_price, quantity, line_total)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              crypto.randomUUID(),
              orderId,
              item.productId,
              item.skuId,
              item.skuCode,
              item.productName,
              item.variantName,
              item.thumbnailUrl,
              item.unitPrice,
              item.quantity,
              item.lineTotal,
            ]
          );
        }

        await conn.query(
          `INSERT INTO order_status_history (id, order_id, status, note, actor) VALUES (?, ?, ?, ?, ?)`,
          [
            crypto.randomUUID(),
            orderId,
            initialStatus,
            paymentMethod === 'COD'
              ? 'Đơn hàng COD đã được xác nhận và giữ kho'
              : 'Đơn hàng đã tạo, đang chờ khách thanh toán trực tuyến (giữ kho 15 phút)',
            req.user!.email,
          ]
        );
      });
    } catch (err) {
      await callService(INVENTORY_SERVICE_URL, '/internal/inventory/release', {
        method: 'POST',
        traceId: req.traceId,
        body: { reservationId: inventoryReservationId, reason: 'Lỗi tạo bản ghi đơn hàng' },
      }).catch(() => undefined);
      if (voucherReservationId) {
        await callService(PROMO_SERVICE_URL, '/internal/vouchers/release', {
          method: 'POST',
          traceId: req.traceId,
          body: { reservationId: voucherReservationId },
        }).catch(() => undefined);
      }
      throw err;
    }

    // STEP 5: Initiate Payment
    let paymentInfo: { paymentId: string; paymentUrl: string | null; status: string };
    try {
      paymentInfo = await callService<{ paymentId: string; paymentUrl: string | null; status: string }>(
        PAYMENT_SERVICE_URL,
        '/internal/payments/create',
        {
          method: 'POST',
          traceId: req.traceId,
          body: { orderId, orderCode, userId: req.user!.id, amount: totalAmount, method: paymentMethod },
        }
      );
      await pool.query('UPDATE orders SET payment_id = ? WHERE id = ?', [paymentInfo.paymentId, orderId]);
    } catch (err) {
      await pool.query(
        `UPDATE orders SET status = 'CANCELLED', cancel_reason = 'Lỗi khởi tạo cổng thanh toán' WHERE id = ?`,
        [orderId]
      );
      await callService(INVENTORY_SERVICE_URL, '/internal/inventory/release', {
        method: 'POST',
        traceId: req.traceId,
        body: { reservationId: inventoryReservationId, reason: 'Bù trừ do lỗi Payment Service' },
      }).catch(() => undefined);
      if (voucherReservationId) {
        await callService(PROMO_SERVICE_URL, '/internal/vouchers/release', {
          method: 'POST',
          traceId: req.traceId,
          body: { reservationId: voucherReservationId },
        }).catch(() => undefined);
      }
      throw err;
    }

    // STEP 6: COD immediate commit
    if (paymentMethod === 'COD') {
      await callService(INVENTORY_SERVICE_URL, '/internal/inventory/commit', {
        method: 'POST',
        traceId: req.traceId,
        body: { reservationId: inventoryReservationId },
      });
      if (voucherReservationId) {
        await callService(PROMO_SERVICE_URL, '/internal/vouchers/commit', {
          method: 'POST',
          traceId: req.traceId,
          body: { reservationId: voucherReservationId },
        }).catch(() => undefined);
      }
      if (usedCart) {
        await pool.query('DELETE FROM cart_items WHERE user_id = ?', [req.user!.id]);
      }
      callService(PROMO_SERVICE_URL, '/internal/notifications/send', {
        method: 'POST',
        traceId: req.traceId,
        body: {
          userId: req.user!.id,
          email: req.user!.email,
          type: 'ORDER_CONFIRMED',
          title: `Đặt hàng thành công #${orderCode}`,
          message: `Đơn hàng COD #${orderCode} trị giá ${totalAmount.toLocaleString('vi-VN')}đ đã được xác nhận.`,
        },
      }).catch(() => undefined);
    } else if (usedCart) {
      await pool.query('DELETE FROM cart_items WHERE user_id = ?', [req.user!.id]);
    }

    const [createdRows] = await pool.query<RowDataPacket[]>('SELECT * FROM orders WHERE id = ?', [orderId]);
    const responsePayload = {
      order: formatOrderRow(createdRows[0], validatedItems),
      payment: paymentInfo,
    };

    if (idempotencyKey) {
      await pool.query(
        `INSERT IGNORE INTO idempotency_keys (idem_key, user_id, order_id, response_payload) VALUES (?, ?, ?, ?)`,
        [idempotencyKey, req.user!.id, orderId, JSON.stringify(responsePayload)]
      );
    }

    sendCreated(res, responsePayload, SERVICE_NAME);
  })
);

// ===================== CUSTOMER ORDERS =====================

app.get(
  '/api/orders',
  requireAuth,
  asyncHandler(async (req, res) => {
    const [orderRows] = await pool.query<RowDataPacket[]>(
      'SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC',
      [req.user!.id]
    );
    const orderIds = orderRows.map((r) => r.id as string);
    const itemsMap = new Map<string, unknown[]>();
    if (orderIds.length > 0) {
      const ph = orderIds.map(() => '?').join(',');
      const [itemRows] = await pool.query<RowDataPacket[]>(`SELECT * FROM order_items WHERE order_id IN (${ph})`, orderIds);
      for (const i of itemRows) {
        const arr = itemsMap.get(i.order_id) || [];
        arr.push({
          id: i.id,
          productId: i.product_id,
          skuId: i.sku_id,
          skuCode: i.sku_code,
          productName: i.product_name,
          variantName: i.variant_name,
          thumbnailUrl: i.thumbnail_url,
          unitPrice: Number(i.unit_price),
          quantity: Number(i.quantity),
          lineTotal: Number(i.line_total),
        });
        itemsMap.set(i.order_id, arr);
      }
    }
    sendSuccess(res, orderRows.map((o) => formatOrderRow(o, itemsMap.get(o.id) || [])), 200, SERVICE_NAME);
  })
);

app.get(
  '/api/orders/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const [orderRows] = await pool.query<RowDataPacket[]>('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (orderRows.length === 0) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.');
    }
    const order = orderRows[0];
    if (order.user_id !== req.user!.id && req.user!.role === 'CUSTOMER') {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền xem đơn hàng này.');
    }

    const [[itemRows], [histRows]] = await Promise.all([
      pool.query<RowDataPacket[]>('SELECT * FROM order_items WHERE order_id = ?', [order.id]),
      pool.query<RowDataPacket[]>('SELECT * FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC', [order.id]),
    ]);

    sendSuccess(
      res,
      formatOrderRow(
        order,
        itemRows.map((i) => ({
          id: i.id,
          productId: i.product_id,
          skuId: i.sku_id,
          skuCode: i.sku_code,
          productName: i.product_name,
          variantName: i.variant_name,
          thumbnailUrl: i.thumbnail_url,
          unitPrice: Number(i.unit_price),
          quantity: Number(i.quantity),
          lineTotal: Number(i.line_total),
        })),
        histRows.map((h) => ({ id: h.id, status: h.status, note: h.note, actor: h.actor, createdAt: h.created_at }))
      ),
      200,
      SERVICE_NAME
    );
  })
);

app.post(
  '/api/orders/:id/cancel',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { reason } = req.body as { reason?: string };
    const [orderRows] = await pool.query<RowDataPacket[]>('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (orderRows.length === 0) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.');
    }
    const order = orderRows[0];
    if (order.user_id !== req.user!.id && req.user!.role === 'CUSTOMER') {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền hủy đơn hàng này.');
    }
    if (!['PENDING_PAYMENT', 'CONFIRMED'].includes(order.status)) {
      throw new AppError(409, 'ORDER_CANNOT_CANCEL', `Đơn hàng đang ở trạng thái ${order.status}, không thể hủy.`);
    }

    const cancelReason = reason?.trim() || 'Khách hàng yêu cầu hủy đơn';
    const shouldRefund = order.payment_status === 'PAID' && Boolean(order.payment_id);
    const nextStatus: OrderStatus = shouldRefund ? 'REFUNDED' : 'CANCELLED';

    await withTransaction(pool, async (conn) => {
      await conn.query(
        `UPDATE orders SET status = ?, payment_status = ?, cancel_reason = ? WHERE id = ?`,
        [nextStatus, shouldRefund ? 'REFUNDED' : 'CANCELLED', cancelReason, order.id]
      );
      await conn.query(
        `INSERT INTO order_status_history (id, order_id, status, note, actor) VALUES (?, ?, ?, ?, ?)`,
        [crypto.randomUUID(), order.id, nextStatus, cancelReason, req.user!.email]
      );
    });

    if (order.inventory_reservation_id) {
      await callService(INVENTORY_SERVICE_URL, '/internal/inventory/release', {
        method: 'POST',
        traceId: req.traceId,
        body: { reservationId: order.inventory_reservation_id, reason: `Hoàn kho do hủy đơn ${order.order_code}` },
      }).catch(() => undefined);
    }
    if (order.voucher_reservation_id) {
      await callService(PROMO_SERVICE_URL, '/internal/vouchers/release', {
        method: 'POST',
        traceId: req.traceId,
        body: { reservationId: order.voucher_reservation_id },
      }).catch(() => undefined);
    }
    if (shouldRefund) {
      await callService(PAYMENT_SERVICE_URL, '/internal/payments/refund', {
        method: 'POST',
        traceId: req.traceId,
        body: { paymentId: order.payment_id, reason: cancelReason },
      }).catch(() => undefined);
    }

    callService(PROMO_SERVICE_URL, '/internal/notifications/send', {
      method: 'POST',
      traceId: req.traceId,
      body: {
        userId: order.user_id,
        email: order.customer_email,
        type: 'ORDER_CANCELLED',
        title: `Đã hủy đơn hàng #${order.order_code}`,
        message: `Đơn hàng #${order.order_code} đã được hủy (${cancelReason}). Tồn kho${shouldRefund ? ' và khoản thanh toán' : ''} đã được hoàn lại.`,
      },
    }).catch(() => undefined);

    sendSuccess(res, { orderId: order.id, orderCode: order.order_code, status: nextStatus, refunded: shouldRefund }, 200, SERVICE_NAME);
  })
);

// ===================== ADMIN ORDERS =====================

app.get(
  '/api/admin/orders',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const [orderRows] = status
      ? await pool.query<RowDataPacket[]>('SELECT * FROM orders WHERE status = ? ORDER BY created_at DESC', [status])
      : await pool.query<RowDataPacket[]>('SELECT * FROM orders ORDER BY created_at DESC');

    const orderIds = orderRows.map((r) => r.id as string);
    const itemsMap = new Map<string, unknown[]>();
    if (orderIds.length > 0) {
      const ph = orderIds.map(() => '?').join(',');
      const [itemRows] = await pool.query<RowDataPacket[]>(`SELECT * FROM order_items WHERE order_id IN (${ph})`, orderIds);
      for (const i of itemRows) {
        const arr = itemsMap.get(i.order_id) || [];
        arr.push({
          skuCode: i.sku_code,
          productName: i.product_name,
          variantName: i.variant_name,
          unitPrice: Number(i.unit_price),
          quantity: Number(i.quantity),
          lineTotal: Number(i.line_total),
        });
        itemsMap.set(i.order_id, arr);
      }
    }
    sendSuccess(res, orderRows.map((o) => formatOrderRow(o, itemsMap.get(o.id) || [])), 200, SERVICE_NAME);
  })
);

app.patch(
  '/api/admin/orders/:id/status',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const { status, note } = req.body as { status?: OrderStatus; note?: string };
    const allowedStatuses: OrderStatus[] = ['CONFIRMED', 'PACKING', 'SHIPPING', 'DELIVERED', 'CANCELLED'];
    if (!status || !allowedStatuses.includes(status)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Trạng thái cập nhật không hợp lệ.');
    }

    const [orderRows] = await pool.query<RowDataPacket[]>('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (orderRows.length === 0) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.');
    }
    const order = orderRows[0];
    const markCodPaid = status === 'DELIVERED' && order.payment_method === 'COD' && order.payment_status !== 'PAID';

    await withTransaction(pool, async (conn) => {
      await conn.query(
        `UPDATE orders SET status = ?, payment_status = ? WHERE id = ?`,
        [status, markCodPaid ? 'PAID' : order.payment_status, order.id]
      );
      await conn.query(
        `INSERT INTO order_status_history (id, order_id, status, note, actor) VALUES (?, ?, ?, ?, ?)`,
        [crypto.randomUUID(), order.id, status, note?.trim() || `Cập nhật trạng thái sang ${status}`, req.user!.email]
      );
    });

    if (status === 'CANCELLED' && order.inventory_reservation_id) {
      await callService(INVENTORY_SERVICE_URL, '/internal/inventory/release', {
        method: 'POST',
        traceId: req.traceId,
        body: { reservationId: order.inventory_reservation_id, reason: `Admin hủy đơn ${order.order_code}` },
      }).catch(() => undefined);
    }
    if (markCodPaid && order.payment_id) {
      await callService(PAYMENT_SERVICE_URL, '/internal/payments/mark-cod-paid', {
        method: 'POST',
        traceId: req.traceId,
        body: { paymentId: order.payment_id },
      }).catch(() => undefined);
    }

    callService(PROMO_SERVICE_URL, '/internal/notifications/send', {
      method: 'POST',
      traceId: req.traceId,
      body: {
        userId: order.user_id,
        email: order.customer_email,
        type: 'ORDER_STATUS_UPDATED',
        title: `Đơn hàng #${order.order_code} chuyển sang ${status}`,
        message: note?.trim() || `Trạng thái đơn hàng #${order.order_code} vừa được cập nhật thành ${status}.`,
      },
    }).catch(() => undefined);

    sendSuccess(res, { orderId: order.id, orderCode: order.order_code, status }, 200, SERVICE_NAME);
  })
);

// ===================== INTERNAL CALLBACKS & STATS =====================

app.post(
  '/internal/orders/:id/payment-callback',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { paymentStatus, transactionRef, reason } = req.body as {
      paymentStatus?: 'PAID' | 'FAILED' | 'CANCELLED';
      transactionRef?: string;
      reason?: string;
    };

    const [orderRows] = await pool.query<RowDataPacket[]>('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (orderRows.length === 0) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.');
    }
    const order = orderRows[0];

    if (order.payment_status === 'PAID' && paymentStatus === 'PAID') {
      sendSuccess(res, { orderId: order.id, status: order.status, idempotent: true }, 200, SERVICE_NAME);
      return;
    }

    if (paymentStatus === 'PAID') {
      await withTransaction(pool, async (conn) => {
        await conn.query(`UPDATE orders SET status = 'CONFIRMED', payment_status = 'PAID' WHERE id = ?`, [order.id]);
        await conn.query(
          `INSERT INTO order_status_history (id, order_id, status, note, actor) VALUES (?, ?, 'CONFIRMED', ?, 'payment-service')`,
          [crypto.randomUUID(), order.id, `Thanh toán trực tuyến thành công (Mã GD: ${transactionRef || 'N/A'})`]
        );
      });

      if (order.inventory_reservation_id) {
        await callService(INVENTORY_SERVICE_URL, '/internal/inventory/commit', {
          method: 'POST',
          traceId: req.traceId,
          body: { reservationId: order.inventory_reservation_id },
        });
      }
      if (order.voucher_reservation_id) {
        await callService(PROMO_SERVICE_URL, '/internal/vouchers/commit', {
          method: 'POST',
          traceId: req.traceId,
          body: { reservationId: order.voucher_reservation_id },
        }).catch(() => undefined);
      }

      callService(PROMO_SERVICE_URL, '/internal/notifications/send', {
        method: 'POST',
        traceId: req.traceId,
        body: {
          userId: order.user_id,
          email: order.customer_email,
          type: 'PAYMENT_SUCCESS',
          title: `Thanh toán thành công đơn #${order.order_code}`,
          message: `Hệ thống đã nhận ${Number(order.total_amount).toLocaleString('vi-VN')}đ cho đơn #${order.order_code}. Tồn kho đã được xuất.`,
        },
      }).catch(() => undefined);

      sendSuccess(res, { orderId: order.id, status: 'CONFIRMED', paymentStatus: 'PAID' }, 200, SERVICE_NAME);
      return;
    }

    const failReason = reason || 'Thanh toán trực tuyến thất bại hoặc khách đã hủy giao dịch';
    await withTransaction(pool, async (conn) => {
      await conn.query(`UPDATE orders SET status = 'CANCELLED', payment_status = ?, cancel_reason = ? WHERE id = ?`, [
        paymentStatus || 'FAILED',
        failReason,
        order.id,
      ]);
      await conn.query(
        `INSERT INTO order_status_history (id, order_id, status, note, actor) VALUES (?, ?, 'CANCELLED', ?, 'payment-service')`,
        [crypto.randomUUID(), order.id, `${failReason} — Tự động hoàn tồn kho & voucher`]
      );
    });

    if (order.inventory_reservation_id) {
      await callService(INVENTORY_SERVICE_URL, '/internal/inventory/release', {
        method: 'POST',
        traceId: req.traceId,
        body: { reservationId: order.inventory_reservation_id, reason: failReason },
      }).catch(() => undefined);
    }
    if (order.voucher_reservation_id) {
      await callService(PROMO_SERVICE_URL, '/internal/vouchers/release', {
        method: 'POST',
        traceId: req.traceId,
        body: { reservationId: order.voucher_reservation_id },
      }).catch(() => undefined);
    }

    callService(PROMO_SERVICE_URL, '/internal/notifications/send', {
      method: 'POST',
      traceId: req.traceId,
      body: {
        userId: order.user_id,
        email: order.customer_email,
        type: 'PAYMENT_FAILED',
        title: `Thanh toán không thành công đơn #${order.order_code}`,
        message: `Đơn hàng #${order.order_code} đã tự động hủy (${failReason}). Tồn kho và mã giảm giá đã được hoàn lại.`,
      },
    }).catch(() => undefined);

    sendSuccess(res, { orderId: order.id, status: 'CANCELLED', paymentStatus: paymentStatus || 'FAILED' }, 200, SERVICE_NAME);
  })
);

app.get(
  '/internal/orders/verify-purchase',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const userId = String(req.query.userId || '');
    const productId = String(req.query.productId || '');
    if (!userId || !productId) {
      sendSuccess(res, { purchased: false }, 200, SERVICE_NAME);
      return;
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT 1 FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       WHERE o.user_id = ? AND oi.product_id = ?
         AND o.status IN ('CONFIRMED', 'PACKING', 'SHIPPING', 'DELIVERED')
       LIMIT 1`,
      [userId, productId]
    );
    sendSuccess(res, { purchased: rows.length > 0 }, 200, SERVICE_NAME);
  })
);

app.get(
  '/internal/orders/stats',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days || 14)));

    const [[summaryRows], [dailyRows], [topRows], [statusRows]] = await Promise.all([
      pool.query<RowDataPacket[]>(`
        SELECT
          COUNT(*) AS total_orders,
          SUM(CASE WHEN status NOT IN ('CANCELLED', 'REFUNDED', 'PENDING_PAYMENT') THEN 1 ELSE 0 END) AS confirmed_orders,
          SUM(CASE WHEN status IN ('CANCELLED', 'REFUNDED') THEN 1 ELSE 0 END) AS cancelled_orders,
          COALESCE(SUM(CASE WHEN payment_status = 'PAID' OR status = 'DELIVERED' THEN total_amount ELSE 0 END), 0) AS paid_revenue,
          COALESCE(SUM(CASE WHEN status NOT IN ('CANCELLED', 'REFUNDED') THEN total_amount ELSE 0 END), 0) AS gross_revenue
        FROM orders
      `),
      pool.query<RowDataPacket[]>(
        `SELECT
           DATE_FORMAT(created_at, '%Y-%m-%d') AS date,
           COUNT(*) AS orders,
           COALESCE(SUM(CASE WHEN status NOT IN ('CANCELLED', 'REFUNDED') THEN total_amount ELSE 0 END), 0) AS revenue
         FROM orders
         WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
         GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
         ORDER BY date ASC`,
        [days]
      ),
      pool.query<RowDataPacket[]>(`
        SELECT
          oi.product_id,
          oi.product_name,
          oi.sku_code,
          SUM(oi.quantity) AS total_sold,
          SUM(oi.line_total) AS total_revenue
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        WHERE o.status NOT IN ('CANCELLED', 'REFUNDED')
        GROUP BY oi.product_id, oi.product_name, oi.sku_code
        ORDER BY total_revenue DESC
        LIMIT 8
      `),
      pool.query<RowDataPacket[]>(`SELECT status, COUNT(*) AS count FROM orders GROUP BY status`),
    ]);

    const s = summaryRows[0];
    const confirmedOrders = Number(s.confirmed_orders || 0);
    const grossRevenue = Number(s.gross_revenue || 0);

    sendSuccess(
      res,
      {
        summary: {
          totalOrders: Number(s.total_orders || 0),
          confirmedOrders,
          cancelledOrders: Number(s.cancelled_orders || 0),
          paidRevenue: Number(s.paid_revenue || 0),
          grossRevenue,
          avgOrderValue: confirmedOrders > 0 ? Math.round(grossRevenue / confirmedOrders) : 0,
        },
        dailyRevenue: dailyRows.map((r) => ({
          date: r.date,
          orders: Number(r.orders),
          revenue: Number(r.revenue),
        })),
        topProducts: topRows.map((r) => ({
          productId: r.product_id,
          productName: r.product_name,
          skuCode: r.sku_code,
          totalSold: Number(r.total_sold),
          totalRevenue: Number(r.total_revenue),
        })),
        ordersByStatus: statusRows.map((r) => ({ status: r.status, count: Number(r.count) })),
      },
      200,
      SERVICE_NAME
    );
  })
);

app.use(createErrorHandler(SERVICE_NAME));

async function bootstrap() {
  pool = await initMysqlPool(getMysqlConfig('order_db'), SERVICE_NAME);
  await initOrderDb(pool);
  app.listen(PORT, () => {
    console.log(`[${SERVICE_NAME}] Listening on http://localhost:${PORT} (MySQL: order_db)`);
  });
}

bootstrap().catch((err) => {
  console.error(`[${SERVICE_NAME}] Fatal startup error:`, err);
  process.exit(1);
});
