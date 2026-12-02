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
  sendCreated,
  sendSuccess,
  type PaymentMethod,
  type Pool,
  type ResultSetHeader,
  type RowDataPacket,
} from '@technova/shared';
import { initPaymentDb } from './db';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const SERVICE_NAME = 'payment-service';
const PORT = Number(process.env.PAYMENT_SERVICE_PORT || 4005);
const ORDER_SERVICE_URL = process.env.ORDER_SERVICE_URL || 'http://localhost:4004';
const FRONTEND_URL = process.env.FRONTEND_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:5173';
const GATEWAY_PUBLIC_URL = process.env.GATEWAY_PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:8000';
const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || 'technova-payment-hmac-secret-2026';

let pool: Pool;
const app = express();

app.use(express.json({ limit: '1mb' }));
app.use(correlationMiddleware);
app.use(extractUserMiddleware);

function signWebhookPayload(transactionRef: string, status: string, amount: number): string {
  return crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(`${transactionRef}|${status}|${amount}`)
    .digest('hex');
}

function buildVnpayUrl(transactionRef: string, amount: number, orderCode: string): string | null {
  const tmnCode = process.env.VNPAY_TMN_CODE;
  const hashSecret = process.env.VNPAY_HASH_SECRET;
  const vnpUrl = process.env.VNPAY_URL || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
  if (!tmnCode || !hashSecret) return null;

  const now = new Date();
  const createDate = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;

  const params: Record<string, string> = {
    vnp_Version: '2.1.0',
    vnp_Command: 'pay',
    vnp_TmnCode: tmnCode,
    vnp_Amount: String(amount * 100),
    vnp_CreateDate: createDate,
    vnp_CurrCode: 'VND',
    vnp_IpAddr: '127.0.0.1',
    vnp_Locale: 'vn',
    vnp_OrderInfo: `Thanh toan don hang ${orderCode}`,
    vnp_OrderType: 'other',
    vnp_ReturnUrl: `${GATEWAY_PUBLIC_URL}/api/payments/vnpay-return`,
    vnp_TxnRef: transactionRef,
  };

  const sortedKeys = Object.keys(params).sort();
  const signData = sortedKeys.map((k) => `${k}=${encodeURIComponent(params[k]).replace(/%20/g, '+')}`).join('&');
  const secureHash = crypto.createHmac('sha512', hashSecret).update(Buffer.from(signData, 'utf-8')).digest('hex');
  return `${vnpUrl}?${signData}&vnp_SecureHash=${secureHash}`;
}

async function processWebhookOutcome(
  paymentRow: Record<string, unknown>,
  outcome: 'PAID' | 'FAILED' | 'CANCELLED',
  reason: string | undefined,
  rawPayload: unknown,
  traceId?: string
) {
  const paymentId = paymentRow.id as string;
  const orderId = paymentRow.order_id as string;
  const transactionRef = paymentRow.transaction_ref as string;

  if (paymentRow.status === 'PAID' && outcome === 'PAID') {
    return { paymentId, orderId, status: 'PAID', idempotent: true };
  }
  if (paymentRow.status !== 'PENDING') {
    throw new AppError(409, 'PAYMENT_ALREADY_FINALIZED', `Giao dịch hiện ở trạng thái ${paymentRow.status}, không thể cập nhật lại.`);
  }

  await pool.query(
    `UPDATE payments
     SET status = ?,
         paid_at = CASE WHEN ? = 'PAID' THEN NOW() ELSE paid_at END,
         failure_reason = ?
     WHERE id = ?`,
    [outcome, outcome, outcome === 'PAID' ? null : reason || 'Giao dịch không thành công tại cổng Sandbox', paymentId]
  );

  await pool.query(
    `INSERT INTO payment_logs (id, payment_id, event_type, payload) VALUES (?, ?, ?, ?)`,
    [crypto.randomUUID(), paymentId, `WEBHOOK_${outcome}`, JSON.stringify(rawPayload)]
  );

  await callService(ORDER_SERVICE_URL, `/internal/orders/${orderId}/payment-callback`, {
    method: 'POST',
    traceId,
    body: { paymentStatus: outcome, transactionRef, reason },
  });

  return { paymentId, orderId, transactionRef, status: outcome };
}

app.get(
  '/health',
  asyncHandler(async (_req, res) => {
    await pool.query('SELECT 1');
    sendSuccess(res, { service: SERVICE_NAME, status: 'UP', database: 'CONNECTED (MySQL)' }, 200, SERVICE_NAME);
  })
);

app.post(
  '/internal/payments/create',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { orderId, orderCode, userId, amount, method } = req.body as {
      orderId?: string;
      orderCode?: string;
      userId?: string;
      amount?: number;
      method?: PaymentMethod;
    };
    if (!orderId || !orderCode || !userId || amount === undefined || !method) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu thông tin khởi tạo giao dịch thanh toán.');
    }

    const paymentId = crypto.randomUUID();
    const transactionRef = `PAY-${Date.now()}-${crypto.randomInt(100, 999)}`;
    let provider = 'TechNova SandboxPay';
    if (method === 'COD') provider = 'Thanh toán khi nhận hàng (COD)';
    if (method === 'SANDBOX_VNPAY' && process.env.VNPAY_TMN_CODE) provider = 'VNPay Sandbox';
    const roundedAmount = Math.round(Number(amount));

    await pool.query(
      `INSERT INTO payments (id, order_id, order_code, user_id, amount, method, provider, transaction_ref, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
      [paymentId, orderId, orderCode, userId, roundedAmount, method, provider, transactionRef]
    );

    await pool.query(
      `INSERT INTO payment_logs (id, payment_id, event_type, payload) VALUES (?, ?, 'PAYMENT_CREATED', ?)`,
      [crypto.randomUUID(), paymentId, JSON.stringify({ orderCode, amount: roundedAmount, method, provider })]
    );

    let paymentUrl: string | null = null;
    if (method === 'SANDBOX_VNPAY') {
      paymentUrl = buildVnpayUrl(transactionRef, roundedAmount, orderCode) || `${FRONTEND_URL}/sandbox-pay/${paymentId}`;
    } else if (method === 'SANDBOX_MOCK') {
      paymentUrl = `${FRONTEND_URL}/sandbox-pay/${paymentId}`;
    }

    sendCreated(
      res,
      {
        paymentId,
        transactionRef,
        status: 'PENDING',
        method,
        provider,
        amount: roundedAmount,
        paymentUrl,
        webhookSignatureExample: signWebhookPayload(transactionRef, 'PAID', roundedAmount),
      },
      SERVICE_NAME
    );
  })
);

app.get(
  '/api/payments/sandbox/:paymentId',
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM payments WHERE id = ?', [req.params.paymentId]);
    if (rows.length === 0) {
      throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Không tìm thấy phiên thanh toán Sandbox.');
    }
    const p = rows[0];
    sendSuccess(
      res,
      {
        id: p.id,
        orderId: p.order_id,
        orderCode: p.order_code,
        amount: Number(p.amount),
        method: p.method,
        provider: p.provider,
        transactionRef: p.transaction_ref,
        status: p.status,
        paidAt: p.paid_at,
        failureReason: p.failure_reason,
        createdAt: p.created_at,
      },
      200,
      SERVICE_NAME
    );
  })
);

app.post(
  '/api/payments/sandbox/:paymentId/complete',
  asyncHandler(async (req, res) => {
    const { outcome, reason } = req.body as { outcome?: 'PAID' | 'FAILED' | 'CANCELLED'; reason?: string };
    if (!outcome || !['PAID', 'FAILED', 'CANCELLED'].includes(outcome)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'outcome phải là PAID, FAILED hoặc CANCELLED.');
    }
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM payments WHERE id = ?', [req.params.paymentId]);
    if (rows.length === 0) {
      throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Không tìm thấy giao dịch thanh toán.');
    }
    const p = rows[0];
    const signature = signWebhookPayload(p.transaction_ref, outcome, Number(p.amount));
    const processed = await processWebhookOutcome(
      p,
      outcome,
      reason,
      { source: 'SANDBOX_SIMULATOR', outcome, signature, reason },
      req.traceId
    );
    sendSuccess(res, processed, 200, SERVICE_NAME);
  })
);

app.post(
  '/api/payments/webhook',
  asyncHandler(async (req, res) => {
    const { transactionRef, status, reason } = req.body as {
      transactionRef?: string;
      status?: 'PAID' | 'FAILED' | 'CANCELLED';
      reason?: string;
    };
    const signature = req.header('x-payment-signature') || (req.body as { signature?: string }).signature;
    if (!transactionRef || !status || !['PAID', 'FAILED', 'CANCELLED'].includes(status)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu transactionRef hoặc status hợp lệ.');
    }
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM payments WHERE transaction_ref = ?', [transactionRef]);
    if (rows.length === 0) {
      throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Không tìm thấy giao dịch tương ứng transactionRef.');
    }
    const p = rows[0];
    const expectedSig = signWebhookPayload(p.transaction_ref, status, Number(p.amount));
    if (!signature || signature !== expectedSig) {
      throw new AppError(401, 'PAYMENT_SIGNATURE_INVALID', 'Chữ ký HMAC Webhook không hợp lệ.');
    }
    const processed = await processWebhookOutcome(p, status, reason, req.body, req.traceId);
    sendSuccess(res, processed, 200, SERVICE_NAME);
  })
);

app.get(
  '/api/payments/vnpay-return',
  asyncHandler(async (req, res) => {
    const txnRef = String(req.query.vnp_TxnRef || '');
    const respCode = String(req.query.vnp_ResponseCode || '');
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM payments WHERE transaction_ref = ?', [txnRef]);
    if (rows.length > 0) {
      const p = rows[0];
      if (p.status === 'PENDING') {
        const outcome = respCode === '00' ? 'PAID' : 'FAILED';
        await processWebhookOutcome(p, outcome, respCode === '00' ? undefined : `VNPay code ${respCode}`, req.query, req.traceId);
      }
      res.redirect(`${FRONTEND_URL}/orders/${p.order_id}`);
      return;
    }
    res.redirect(`${FRONTEND_URL}/orders`);
  })
);

app.get(
  '/api/payments/order/:orderId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1',
      [req.params.orderId]
    );
    if (rows.length === 0) {
      throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Không tìm thấy thông tin thanh toán cho đơn hàng này.');
    }
    const p = rows[0];
    if (p.user_id !== req.user!.id && req.user!.role === 'CUSTOMER') {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền xem giao dịch này.');
    }
    sendSuccess(
      res,
      {
        id: p.id,
        orderId: p.order_id,
        orderCode: p.order_code,
        amount: Number(p.amount),
        method: p.method,
        provider: p.provider,
        transactionRef: p.transaction_ref,
        status: p.status,
        paidAt: p.paid_at,
        refundedAt: p.refunded_at,
        failureReason: p.failure_reason,
        createdAt: p.created_at,
      },
      200,
      SERVICE_NAME
    );
  })
);

app.get(
  '/api/admin/payments',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (_req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM payments ORDER BY created_at DESC LIMIT 100');
    sendSuccess(
      res,
      rows.map((p) => ({
        id: p.id,
        orderId: p.order_id,
        orderCode: p.order_code,
        userId: p.user_id,
        amount: Number(p.amount),
        method: p.method,
        provider: p.provider,
        transactionRef: p.transaction_ref,
        status: p.status,
        paidAt: p.paid_at,
        refundedAt: p.refunded_at,
        failureReason: p.failure_reason,
        createdAt: p.created_at,
      })),
      200,
      SERVICE_NAME
    );
  })
);

app.post(
  '/internal/payments/refund',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { paymentId, reason } = req.body as { paymentId?: string; reason?: string };
    if (!paymentId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu paymentId.');
    }
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE payments SET status = 'REFUNDED', refunded_at = NOW(), failure_reason = ? WHERE id = ? AND status = 'PAID'`,
      [reason || 'Hoàn tiền do hủy đơn hàng', paymentId]
    );
    if (result.affectedRows > 0) {
      await pool.query(
        `INSERT INTO payment_logs (id, payment_id, event_type, payload) VALUES (?, ?, 'PAYMENT_REFUNDED', ?)`,
        [crypto.randomUUID(), paymentId, JSON.stringify({ reason })]
      );
    }
    sendSuccess(res, { refunded: result.affectedRows > 0, paymentId }, 200, SERVICE_NAME);
  })
);

app.post(
  '/internal/payments/mark-cod-paid',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { paymentId } = req.body as { paymentId?: string };
    if (!paymentId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu paymentId.');
    }
    await pool.query(`UPDATE payments SET status = 'PAID', paid_at = NOW() WHERE id = ? AND method = 'COD'`, [paymentId]);
    await pool.query(
      `INSERT INTO payment_logs (id, payment_id, event_type, payload) VALUES (?, ?, 'COD_COLLECTED', '{"note":"Đã thu tiền COD khi giao hàng"}')`,
      [crypto.randomUUID(), paymentId]
    );
    sendSuccess(res, { paymentId, status: 'PAID' }, 200, SERVICE_NAME);
  })
);

app.use(createErrorHandler(SERVICE_NAME));

async function bootstrap() {
  pool = await initMysqlPool(getMysqlConfig('payment_db'), SERVICE_NAME);
  await initPaymentDb(pool);
  app.listen(PORT, () => {
    console.log(`[${SERVICE_NAME}] Listening on http://localhost:${PORT} (MySQL: payment_db)`);
  });
}

bootstrap().catch((err) => {
  console.error(`[${SERVICE_NAME}] Fatal startup error:`, err);
  process.exit(1);
});
