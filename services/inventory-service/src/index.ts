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
  requireRole,
  safeParseJson,
  sendCreated,
  sendSuccess,
  withTransaction,
  type Pool,
  type ResultSetHeader,
  type RowDataPacket,
} from '@technova/shared';
import { initInventoryDb } from './db';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const SERVICE_NAME = 'inventory-service';
const PORT = Number(process.env.INVENTORY_SERVICE_PORT || 4003);
const PROMO_SERVICE_URL = process.env.PROMO_SERVICE_URL || 'http://localhost:4006';

let pool: Pool;
const app = express();

app.use(express.json({ limit: '1mb' }));
app.use(correlationMiddleware);
app.use(extractUserMiddleware);

interface ReserveItemInput {
  skuId: string;
  quantity: number;
}

app.get(
  '/health',
  asyncHandler(async (_req, res) => {
    await pool.query('SELECT 1');
    sendSuccess(res, { service: SERVICE_NAME, status: 'UP', database: 'CONNECTED (MySQL)' }, 200, SERVICE_NAME);
  })
);

app.post(
  '/api/inventory/batch',
  asyncHandler(async (req, res) => {
    const { skuIds } = req.body as { skuIds?: string[] };
    if (!Array.isArray(skuIds) || skuIds.length === 0) {
      sendSuccess(res, {}, 200, SERVICE_NAME);
      return;
    }
    const placeholders = skuIds.map(() => '?').join(',');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT sku_id, sku_code, available_qty, reserved_qty, low_stock_threshold FROM stock_items WHERE sku_id IN (${placeholders})`,
      skuIds
    );
    const map: Record<string, { skuCode: string; availableQty: number; reservedQty: number; inStock: boolean; lowStock: boolean }> = {};
    for (const r of rows) {
      map[r.sku_id] = {
        skuCode: r.sku_code,
        availableQty: Number(r.available_qty),
        reservedQty: Number(r.reserved_qty),
        inStock: Number(r.available_qty) > 0,
        lowStock: Number(r.available_qty) <= Number(r.low_stock_threshold),
      };
    }
    sendSuccess(res, map, 200, SERVICE_NAME);
  })
);

app.get(
  '/api/inventory/:skuId',
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT sku_id, sku_code, product_name, available_qty, reserved_qty, low_stock_threshold, updated_at FROM stock_items WHERE sku_id = ?',
      [req.params.skuId]
    );
    if (rows.length === 0) {
      throw new AppError(404, 'SKU_NOT_FOUND', 'Không tìm thấy thông tin tồn kho cho SKU này.');
    }
    const r = rows[0];
    sendSuccess(
      res,
      {
        skuId: r.sku_id,
        skuCode: r.sku_code,
        productName: r.product_name,
        availableQty: Number(r.available_qty),
        reservedQty: Number(r.reserved_qty),
        lowStockThreshold: Number(r.low_stock_threshold),
        inStock: Number(r.available_qty) > 0,
        updatedAt: r.updated_at,
      },
      200,
      SERVICE_NAME
    );
  })
);

app.get(
  '/api/admin/inventory',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (_req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT sku_id, sku_code, product_name, available_qty, reserved_qty, low_stock_threshold, updated_at
       FROM stock_items ORDER BY (available_qty <= low_stock_threshold) DESC, available_qty ASC`
    );
    sendSuccess(
      res,
      rows.map((r) => ({
        skuId: r.sku_id,
        skuCode: r.sku_code,
        productName: r.product_name,
        availableQty: Number(r.available_qty),
        reservedQty: Number(r.reserved_qty),
        lowStockThreshold: Number(r.low_stock_threshold),
        isLowStock: Number(r.available_qty) <= Number(r.low_stock_threshold),
        updatedAt: r.updated_at,
      })),
      200,
      SERVICE_NAME
    );
  })
);

app.get(
  '/api/admin/inventory/low-stock',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (_req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT sku_id, sku_code, product_name, available_qty, reserved_qty, low_stock_threshold, updated_at
       FROM stock_items WHERE available_qty <= low_stock_threshold ORDER BY available_qty ASC`
    );
    sendSuccess(
      res,
      rows.map((r) => ({
        skuId: r.sku_id,
        skuCode: r.sku_code,
        productName: r.product_name,
        availableQty: Number(r.available_qty),
        reservedQty: Number(r.reserved_qty),
        lowStockThreshold: Number(r.low_stock_threshold),
        updatedAt: r.updated_at,
      })),
      200,
      SERVICE_NAME
    );
  })
);

app.get(
  '/api/admin/inventory/movements',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, sku_id, sku_code, movement_type, quantity_delta, reference_id, note, created_at
       FROM stock_movements ORDER BY created_at DESC LIMIT ?`,
      [limit]
    );
    sendSuccess(
      res,
      rows.map((r) => ({
        id: r.id,
        skuId: r.sku_id,
        skuCode: r.sku_code,
        movementType: r.movement_type,
        quantityDelta: Number(r.quantity_delta),
        referenceId: r.reference_id,
        note: r.note,
        createdAt: r.created_at,
      })),
      200,
      SERVICE_NAME
    );
  })
);

app.post(
  '/api/admin/inventory/import',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const { skuId, quantity, note } = req.body as { skuId?: string; quantity?: number; note?: string };
    if (!skuId || !Number.isInteger(quantity) || (quantity ?? 0) <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Cần cung cấp skuId và số lượng nhập kho (> 0).');
    }

    const updated = await withTransaction(pool, async (conn) => {
      const [resUpd] = await conn.query<ResultSetHeader>(
        'UPDATE stock_items SET available_qty = available_qty + ? WHERE sku_id = ?',
        [quantity, skuId]
      );
      if (resUpd.affectedRows === 0) {
        throw new AppError(404, 'SKU_NOT_FOUND', 'Không tìm thấy SKU trong kho.');
      }
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT sku_id, sku_code, product_name, available_qty, reserved_qty FROM stock_items WHERE sku_id = ?',
        [skuId]
      );
      const row = rows[0];
      await conn.query(
        `INSERT INTO stock_movements (id, sku_id, sku_code, movement_type, quantity_delta, reference_id, note)
         VALUES (?, ?, ?, 'IMPORT', ?, ?, ?)`,
        [crypto.randomUUID(), skuId, row.sku_code, quantity, `ADMIN-${req.user!.id.slice(0, 8)}`, note?.trim() || 'Nhập bổ sung tồn kho']
      );
      return row;
    });

    sendSuccess(
      res,
      {
        skuId: updated.sku_id,
        skuCode: updated.sku_code,
        productName: updated.product_name,
        availableQty: Number(updated.available_qty),
        reservedQty: Number(updated.reserved_qty),
      },
      200,
      SERVICE_NAME
    );
  })
);

app.post(
  '/internal/inventory/init-sku',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { skuId, skuCode, productName, availableQty = 10, lowStockThreshold = 5 } = req.body as {
      skuId?: string;
      skuCode?: string;
      productName?: string;
      availableQty?: number;
      lowStockThreshold?: number;
    };
    if (!skuId || !skuCode || !productName) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu skuId, skuCode hoặc productName.');
    }

    await withTransaction(pool, async (conn) => {
      await conn.query(
        `INSERT IGNORE INTO stock_items (sku_id, sku_code, product_name, available_qty, low_stock_threshold)
         VALUES (?, ?, ?, ?, ?)`,
        [skuId, skuCode, productName, Math.max(0, availableQty), lowStockThreshold]
      );
      await conn.query(
        `INSERT INTO stock_movements (id, sku_id, sku_code, movement_type, quantity_delta, reference_id, note)
         VALUES (?, ?, ?, 'IMPORT', ?, 'PRODUCT-INIT', 'Khởi tạo tồn kho cho sản phẩm mới')`,
        [crypto.randomUUID(), skuId, skuCode, Math.max(0, availableQty)]
      );
    });

    sendCreated(res, { skuId, skuCode, availableQty }, SERVICE_NAME);
  })
);

app.post(
  '/internal/inventory/check',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { items } = req.body as { items?: ReserveItemInput[] };
    if (!Array.isArray(items) || items.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Danh sách sản phẩm kiểm tra tồn kho không hợp lệ.');
    }
    const skuIds = items.map((i) => i.skuId);
    const placeholders = skuIds.map(() => '?').join(',');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT sku_id, sku_code, product_name, available_qty FROM stock_items WHERE sku_id IN (${placeholders})`,
      skuIds
    );
    const byId = new Map(rows.map((r) => [r.sku_id, r]));

    const shortages: Array<{ skuId: string; skuCode?: string; productName?: string; requested: number; available: number }> = [];
    for (const item of items) {
      const row = byId.get(item.skuId);
      const avail = row ? Number(row.available_qty) : 0;
      if (avail < item.quantity) {
        shortages.push({
          skuId: item.skuId,
          skuCode: row?.sku_code,
          productName: row?.product_name,
          requested: item.quantity,
          available: avail,
        });
      }
    }
    sendSuccess(res, { available: shortages.length === 0, shortages }, 200, SERVICE_NAME);
  })
);

app.post(
  '/internal/inventory/reserve',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { orderRef, items, ttlMinutes = 15 } = req.body as {
      orderRef?: string;
      items?: ReserveItemInput[];
      ttlMinutes?: number;
    };
    if (!orderRef || !Array.isArray(items) || items.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Cần orderRef và danh sách items để giữ tồn kho.');
    }

    const mergedMap = new Map<string, number>();
    for (const item of items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new AppError(400, 'INVALID_QUANTITY', 'Số lượng đặt phải là số nguyên dương.');
      }
      mergedMap.set(item.skuId, (mergedMap.get(item.skuId) || 0) + item.quantity);
    }
    const sortedItems = Array.from(mergedMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([skuId, quantity]) => ({ skuId, quantity }));

    const reservation = await withTransaction(pool, async (conn) => {
      const shortages: Array<{ skuId: string; skuCode?: string; productName?: string; requested: number; available: number }> = [];
      const lockedRows = new Map<string, { sku_id: string; sku_code: string; product_name: string; available_qty: number }>();

      for (const item of sortedItems) {
        const [lockRows] = await conn.query<RowDataPacket[]>(
          'SELECT sku_id, sku_code, product_name, available_qty FROM stock_items WHERE sku_id = ? FOR UPDATE',
          [item.skuId]
        );
        if (lockRows.length === 0) {
          shortages.push({ skuId: item.skuId, requested: item.quantity, available: 0 });
        } else {
          const row = lockRows[0] as { sku_id: string; sku_code: string; product_name: string; available_qty: number };
          lockedRows.set(item.skuId, row);
          if (Number(row.available_qty) < item.quantity) {
            shortages.push({
              skuId: item.skuId,
              skuCode: row.sku_code,
              productName: row.product_name,
              requested: item.quantity,
              available: Number(row.available_qty),
            });
          }
        }
      }

      if (shortages.length > 0) {
        throw new AppError(
          409,
          'INSUFFICIENT_STOCK',
          `Không đủ hàng tồn kho cho ${shortages.map((s) => `${s.productName || s.skuId} (còn ${s.available}, đặt ${s.requested})`).join('; ')}.`,
          { shortages }
        );
      }

      const reservationId = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + Math.max(1, ttlMinutes) * 60 * 1000);
      await conn.query(
        `INSERT INTO stock_reservations (id, order_ref, items, status, expires_at) VALUES (?, ?, ?, 'RESERVED', ?)`,
        [reservationId, orderRef, JSON.stringify(sortedItems), expiresAt]
      );

      for (const item of sortedItems) {
        const row = lockedRows.get(item.skuId)!;
        await conn.query(
          'UPDATE stock_items SET available_qty = available_qty - ?, reserved_qty = reserved_qty + ? WHERE sku_id = ?',
          [item.quantity, item.quantity, item.skuId]
        );
        await conn.query(
          `INSERT INTO stock_movements (id, sku_id, sku_code, movement_type, quantity_delta, reference_id, note)
           VALUES (?, ?, ?, 'RESERVE', ?, ?, ?)`,
          [crypto.randomUUID(), item.skuId, row.sku_code, -item.quantity, orderRef, `Giữ chỗ tồn kho cho đơn ${orderRef}`]
        );
      }

      return { reservationId, orderRef, status: 'RESERVED', expiresAt };
    });

    sendCreated(res, reservation, SERVICE_NAME);
  })
);

app.post(
  '/internal/inventory/commit',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { reservationId } = req.body as { reservationId?: string };
    if (!reservationId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu reservationId.');
    }

    const lowStockAlerts: Array<{ skuCode: string; productName: string; availableQty: number }> = [];

    const result = await withTransaction(pool, async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM stock_reservations WHERE id = ? FOR UPDATE',
        [reservationId]
      );
      if (rows.length === 0) {
        throw new AppError(404, 'RESERVATION_NOT_FOUND', 'Không tìm thấy phiếu giữ chỗ tồn kho.');
      }
      const reservation = rows[0];
      if (reservation.status === 'COMMITTED') {
        return { reservationId, status: 'COMMITTED', alreadyCommitted: true };
      }
      if (reservation.status !== 'RESERVED') {
        throw new AppError(409, 'RESERVATION_NOT_ACTIVE', `Phiếu giữ kho hiện ở trạng thái ${reservation.status}, không thể xác nhận.`);
      }

      const items = safeParseJson<ReserveItemInput[]>(reservation.items, []);
      for (const item of items) {
        await conn.query(
          'UPDATE stock_items SET reserved_qty = GREATEST(0, reserved_qty - ?) WHERE sku_id = ?',
          [item.quantity, item.skuId]
        );
        const [stockRows] = await conn.query<RowDataPacket[]>(
          'SELECT sku_code, product_name, available_qty, low_stock_threshold FROM stock_items WHERE sku_id = ?',
          [item.skuId]
        );
        if (stockRows.length > 0) {
          const s = stockRows[0];
          await conn.query(
            `INSERT INTO stock_movements (id, sku_id, sku_code, movement_type, quantity_delta, reference_id, note)
             VALUES (?, ?, ?, 'COMMIT', 0, ?, ?)`,
            [crypto.randomUUID(), item.skuId, s.sku_code, reservation.order_ref, `Xác nhận xuất kho đơn ${reservation.order_ref} (${item.quantity} sp)`]
          );
          if (Number(s.available_qty) <= Number(s.low_stock_threshold)) {
            lowStockAlerts.push({
              skuCode: s.sku_code,
              productName: s.product_name,
              availableQty: Number(s.available_qty),
            });
          }
        }
      }

      await conn.query(`UPDATE stock_reservations SET status = 'COMMITTED' WHERE id = ?`, [reservationId]);
      return { reservationId, status: 'COMMITTED', alreadyCommitted: false };
    });

    for (const alert of lowStockAlerts) {
      callService(PROMO_SERVICE_URL, '/internal/notifications/send', {
        method: 'POST',
        traceId: req.traceId,
        body: {
          userId: '11111111-1111-4111-8111-111111111101',
          type: 'LOW_STOCK_ALERT',
          title: `Cảnh báo tồn kho thấp: ${alert.skuCode}`,
          message: `Sản phẩm ${alert.productName} chỉ còn ${alert.availableQty} chiếc trong kho. Vui lòng nhập bổ sung.`,
        },
      }).catch(() => undefined);
    }

    sendSuccess(res, result, 200, SERVICE_NAME);
  })
);

app.post(
  '/internal/inventory/release',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { reservationId, reason } = req.body as { reservationId?: string; reason?: string };
    if (!reservationId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu reservationId.');
    }

    const result = await withTransaction(pool, async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM stock_reservations WHERE id = ? FOR UPDATE',
        [reservationId]
      );
      if (rows.length === 0) {
        throw new AppError(404, 'RESERVATION_NOT_FOUND', 'Không tìm thấy phiếu giữ chỗ tồn kho.');
      }
      const reservation = rows[0];
      if (['RELEASED', 'RETURNED', 'EXPIRED'].includes(reservation.status)) {
        return { reservationId, status: reservation.status, alreadyReleased: true };
      }

      const items = safeParseJson<ReserveItemInput[]>(reservation.items, []);
      const wasCommitted = reservation.status === 'COMMITTED';
      const nextStatus = wasCommitted ? 'RETURNED' : 'RELEASED';
      const movementType = wasCommitted ? 'RETURN' : 'RELEASE';

      for (const item of items) {
        await conn.query(
          wasCommitted
            ? 'UPDATE stock_items SET available_qty = available_qty + ? WHERE sku_id = ?'
            : 'UPDATE stock_items SET available_qty = available_qty + ?, reserved_qty = GREATEST(0, reserved_qty - ?) WHERE sku_id = ?',
          wasCommitted ? [item.quantity, item.skuId] : [item.quantity, item.quantity, item.skuId]
        );
        const [stockRows] = await conn.query<RowDataPacket[]>(
          'SELECT sku_code FROM stock_items WHERE sku_id = ?',
          [item.skuId]
        );
        if (stockRows.length > 0) {
          await conn.query(
            `INSERT INTO stock_movements (id, sku_id, sku_code, movement_type, quantity_delta, reference_id, note)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              crypto.randomUUID(),
              item.skuId,
              stockRows[0].sku_code,
              movementType,
              item.quantity,
              reservation.order_ref,
              reason || `Hoàn kho cho đơn ${reservation.order_ref}`,
            ]
          );
        }
      }

      await conn.query('UPDATE stock_reservations SET status = ? WHERE id = ?', [nextStatus, reservationId]);
      return { reservationId, status: nextStatus, alreadyReleased: false };
    });

    sendSuccess(res, result, 200, SERVICE_NAME);
  })
);

async function sweepExpiredReservations(): Promise<void> {
  try {
    const [expired] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM stock_reservations WHERE status = 'RESERVED' AND expires_at < NOW() LIMIT 20`
    );
    for (const row of expired) {
      await withTransaction(pool, async (conn) => {
        const [locked] = await conn.query<RowDataPacket[]>(
          `SELECT * FROM stock_reservations WHERE id = ? AND status = 'RESERVED' FOR UPDATE`,
          [row.id]
        );
        if (locked.length === 0) return;
        const reservation = locked[0];
        const items = safeParseJson<ReserveItemInput[]>(reservation.items, []);
        for (const item of items) {
          await conn.query(
            'UPDATE stock_items SET available_qty = available_qty + ?, reserved_qty = GREATEST(0, reserved_qty - ?) WHERE sku_id = ?',
            [item.quantity, item.quantity, item.skuId]
          );
          const [sRows] = await conn.query<RowDataPacket[]>('SELECT sku_code FROM stock_items WHERE sku_id = ?', [item.skuId]);
          if (sRows.length > 0) {
            await conn.query(
              `INSERT INTO stock_movements (id, sku_id, sku_code, movement_type, quantity_delta, reference_id, note)
               VALUES (?, ?, ?, 'EXPIRE', ?, ?, 'Tự động hoàn kho do hết thời hạn giữ chỗ thanh toán')`,
              [crypto.randomUUID(), item.skuId, sRows[0].sku_code, item.quantity, reservation.order_ref]
            );
          }
        }
        await conn.query(`UPDATE stock_reservations SET status = 'EXPIRED' WHERE id = ?`, [row.id]);
      });
    }
  } catch (err) {
    console.warn(`[${SERVICE_NAME}] Expired reservation sweep warning:`, (err as Error).message);
  }
}

app.use(createErrorHandler(SERVICE_NAME));

async function bootstrap() {
  pool = await initMysqlPool(getMysqlConfig('inventory_db'), SERVICE_NAME);
  await initInventoryDb(pool);
  setInterval(sweepExpiredReservations, 60 * 1000);
  app.listen(PORT, () => {
    console.log(`[${SERVICE_NAME}] Listening on http://localhost:${PORT} (MySQL: inventory_db)`);
  });
}

bootstrap().catch((err) => {
  console.error(`[${SERVICE_NAME}] Fatal startup error:`, err);
  process.exit(1);
});
