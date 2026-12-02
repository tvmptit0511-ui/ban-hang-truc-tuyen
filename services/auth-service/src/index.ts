import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import {
  AppError,
  asyncHandler,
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
  type AuthUser,
  type Pool,
  type ResultSetHeader,
  type RowDataPacket,
  type UserRole,
} from '@technova/shared';
import { initAuthDb } from './db';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const SERVICE_NAME = 'auth-service';
const PORT = Number(process.env.AUTH_SERVICE_PORT || 4001);
const JWT_SECRET = process.env.JWT_SECRET || 'technova-soa-super-secret-jwt-key-2026';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'technova-soa-super-secret-refresh-key-2026';
const JWT_EXPIRES_IN = (process.env.JWT_EXPIRES_IN || '2h') as jwt.SignOptions['expiresIn'];
const JWT_REFRESH_EXPIRES_IN = (process.env.JWT_REFRESH_EXPIRES_IN || '7d') as jwt.SignOptions['expiresIn'];

let pool: Pool;
const app = express();

app.use(express.json({ limit: '1mb' }));
app.use(correlationMiddleware);
app.use(extractUserMiddleware);

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function issueTokens(user: AuthUser): Promise<{ accessToken: string; refreshToken: string }> {
  const payload: AuthUser = {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
  };
  const accessToken = jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
  const refreshToken = jwt.sign({ id: user.id, type: 'refresh' }, JWT_REFRESH_SECRET, {
    expiresIn: JWT_REFRESH_EXPIRES_IN,
  });
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await pool.query(
    'INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)',
    [crypto.randomUUID(), user.id, hashToken(refreshToken), expiresAt]
  );
  return { accessToken, refreshToken };
}

app.get(
  '/health',
  asyncHandler(async (_req, res) => {
    await pool.query('SELECT 1');
    sendSuccess(res, { service: SERVICE_NAME, status: 'UP', database: 'CONNECTED (MySQL)' }, 200, SERVICE_NAME);
  })
);

app.post(
  '/api/auth/register',
  asyncHandler(async (req, res) => {
    const { email, password, fullName, phone } = req.body as {
      email?: string;
      password?: string;
      fullName?: string;
      phone?: string;
    };

    if (!email || !password || !fullName) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Email, mật khẩu và họ tên là bắt buộc.');
    }
    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      throw new AppError(400, 'INVALID_EMAIL', 'Định dạng email không hợp lệ.');
    }
    if (password.length < 6) {
      throw new AppError(400, 'WEAK_PASSWORD', 'Mật khẩu phải có ít nhất 6 ký tự.');
    }

    const [exists] = await pool.query<RowDataPacket[]>('SELECT id FROM users WHERE email = ?', [normalizedEmail]);
    if (exists.length > 0) {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Email này đã được đăng ký trong hệ thống.');
    }

    const id = crypto.randomUUID();
    const passwordHash = await bcrypt.hash(password, 10);
    await pool.query(
      `INSERT INTO users (id, email, password_hash, full_name, phone, role)
       VALUES (?, ?, ?, ?, ?, 'CUSTOMER')`,
      [id, normalizedEmail, passwordHash, fullName.trim(), phone?.trim() || null]
    );

    const user: AuthUser = { id, email: normalizedEmail, fullName: fullName.trim(), role: 'CUSTOMER' };
    const tokens = await issueTokens(user);
    sendCreated(
      res,
      {
        user: { id, email: normalizedEmail, fullName: fullName.trim(), phone: phone?.trim() || null, role: 'CUSTOMER' },
        ...tokens,
      },
      SERVICE_NAME
    );
  })
);

app.post(
  '/api/auth/login',
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Vui lòng nhập email và mật khẩu.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT id, email, password_hash, full_name, phone, role, is_active FROM users WHERE email = ?',
      [email.trim().toLowerCase()]
    );
    if (rows.length === 0) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Email hoặc mật khẩu không chính xác.');
    }
    const row = rows[0];
    if (!row.is_active) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Tài khoản này đã bị vô hiệu hóa.');
    }

    const matched = await bcrypt.compare(password, row.password_hash);
    if (!matched) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Email hoặc mật khẩu không chính xác.');
    }

    const user: AuthUser = { id: row.id, email: row.email, fullName: row.full_name, role: row.role };
    const tokens = await issueTokens(user);
    sendSuccess(
      res,
      {
        user: { id: row.id, email: row.email, fullName: row.full_name, phone: row.phone, role: row.role },
        ...tokens,
      },
      200,
      SERVICE_NAME
    );
  })
);

app.post(
  '/api/auth/refresh',
  asyncHandler(async (req, res) => {
    const { refreshToken } = req.body as { refreshToken?: string };
    if (!refreshToken) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu refreshToken.');
    }

    let decoded: { id: string };
    try {
      decoded = jwt.verify(refreshToken, JWT_REFRESH_SECRET) as { id: string };
    } catch {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token không hợp lệ hoặc đã hết hạn.');
    }

    const [tokenRows] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM refresh_tokens WHERE user_id = ? AND token_hash = ? AND revoked = 0 AND expires_at > NOW()`,
      [decoded.id, hashToken(refreshToken)]
    );
    if (tokenRows.length === 0) {
      throw new AppError(401, 'REFRESH_TOKEN_REVOKED', 'Refresh token đã bị thu hồi hoặc không tồn tại.');
    }

    const [userRows] = await pool.query<RowDataPacket[]>(
      'SELECT id, email, full_name, phone, role, is_active FROM users WHERE id = ?',
      [decoded.id]
    );
    if (userRows.length === 0 || !userRows[0].is_active) {
      throw new AppError(401, 'USER_NOT_FOUND', 'Tài khoản không tồn tại hoặc đã bị khóa.');
    }

    await pool.query('UPDATE refresh_tokens SET revoked = 1 WHERE id = ?', [tokenRows[0].id]);
    const u = userRows[0];
    const tokens = await issueTokens({ id: u.id, email: u.email, fullName: u.full_name, role: u.role });
    sendSuccess(res, tokens, 200, SERVICE_NAME);
  })
);

app.post(
  '/api/auth/logout',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { refreshToken } = req.body as { refreshToken?: string };
    if (refreshToken) {
      await pool.query('UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ? AND token_hash = ?', [
        req.user!.id,
        hashToken(refreshToken),
      ]);
    } else {
      await pool.query('UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?', [req.user!.id]);
    }
    sendSuccess(res, { message: 'Đăng xuất thành công.' }, 200, SERVICE_NAME);
  })
);

app.get(
  '/api/users/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT id, email, full_name, phone, role, created_at FROM users WHERE id = ?',
      [req.user!.id]
    );
    if (rows.length === 0) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy hồ sơ người dùng.');
    }
    const r = rows[0];
    sendSuccess(
      res,
      { id: r.id, email: r.email, fullName: r.full_name, phone: r.phone, role: r.role, createdAt: r.created_at },
      200,
      SERVICE_NAME
    );
  })
);

app.put(
  '/api/users/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { fullName, phone } = req.body as { fullName?: string; phone?: string };
    if (!fullName || fullName.trim().length < 2) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Họ tên phải có ít nhất 2 ký tự.');
    }
    await pool.query('UPDATE users SET full_name = ?, phone = ? WHERE id = ?', [
      fullName.trim(),
      phone?.trim() || null,
      req.user!.id,
    ]);
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT id, email, full_name, phone, role FROM users WHERE id = ?',
      [req.user!.id]
    );
    const r = rows[0];
    sendSuccess(res, { id: r.id, email: r.email, fullName: r.full_name, phone: r.phone, role: r.role }, 200, SERVICE_NAME);
  })
);

app.put(
  '/api/users/me/password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body as { currentPassword?: string; newPassword?: string };
    if (!currentPassword || !newPassword || newPassword.length < 6) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Vui lòng nhập mật khẩu hiện tại và mật khẩu mới (>= 6 ký tự).');
    }
    const [rows] = await pool.query<RowDataPacket[]>('SELECT password_hash FROM users WHERE id = ?', [req.user!.id]);
    const ok = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!ok) {
      throw new AppError(400, 'WRONG_PASSWORD', 'Mật khẩu hiện tại không đúng.');
    }
    const nextHash = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [nextHash, req.user!.id]);
    sendSuccess(res, { message: 'Đổi mật khẩu thành công.' }, 200, SERVICE_NAME);
  })
);

app.get(
  '/api/users/me/addresses',
  requireAuth,
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, recipient_name, phone, province, district, ward, street_address, is_default, created_at
       FROM addresses WHERE user_id = ? ORDER BY is_default DESC, created_at DESC`,
      [req.user!.id]
    );
    sendSuccess(
      res,
      rows.map((r) => ({
        id: r.id,
        recipientName: r.recipient_name,
        phone: r.phone,
        province: r.province,
        district: r.district,
        ward: r.ward,
        streetAddress: r.street_address,
        isDefault: Boolean(r.is_default),
        createdAt: r.created_at,
      })),
      200,
      SERVICE_NAME
    );
  })
);

app.post(
  '/api/users/me/addresses',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { recipientName, phone, province, district, ward, streetAddress, isDefault } = req.body as {
      recipientName?: string;
      phone?: string;
      province?: string;
      district?: string;
      ward?: string;
      streetAddress?: string;
      isDefault?: boolean;
    };

    if (!recipientName || !phone || !province || !district || !ward || !streetAddress) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Vui lòng điền đầy đủ thông tin địa chỉ giao hàng.');
    }
    if (isDefault) {
      await pool.query('UPDATE addresses SET is_default = 0 WHERE user_id = ?', [req.user!.id]);
    }
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO addresses (id, user_id, recipient_name, phone, province, district, ward, street_address, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, req.user!.id, recipientName.trim(), phone.trim(), province.trim(), district.trim(), ward.trim(), streetAddress.trim(), isDefault ? 1 : 0]
    );
    sendCreated(
      res,
      {
        id,
        recipientName: recipientName.trim(),
        phone: phone.trim(),
        province: province.trim(),
        district: district.trim(),
        ward: ward.trim(),
        streetAddress: streetAddress.trim(),
        isDefault: Boolean(isDefault),
      },
      SERVICE_NAME
    );
  })
);

app.delete(
  '/api/users/me/addresses/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const [result] = await pool.query<ResultSetHeader>('DELETE FROM addresses WHERE id = ? AND user_id = ?', [
      req.params.id,
      req.user!.id,
    ]);
    if (result.affectedRows === 0) {
      throw new AppError(404, 'ADDRESS_NOT_FOUND', 'Không tìm thấy địa chỉ.');
    }
    sendSuccess(res, { deletedId: req.params.id }, 200, SERVICE_NAME);
  })
);

app.get(
  '/api/admin/users',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (_req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT id, email, full_name, phone, role, is_active, created_at FROM users ORDER BY created_at DESC'
    );
    sendSuccess(
      res,
      rows.map((r) => ({
        id: r.id,
        email: r.email,
        fullName: r.full_name,
        phone: r.phone,
        role: r.role,
        isActive: Boolean(r.is_active),
        createdAt: r.created_at,
      })),
      200,
      SERVICE_NAME
    );
  })
);

app.patch(
  '/api/admin/users/:id/role',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const { role, isActive } = req.body as { role?: UserRole; isActive?: boolean };
    const updates: string[] = [];
    const values: unknown[] = [];
    if (role && ['CUSTOMER', 'STAFF', 'ADMIN'].includes(role)) {
      updates.push('role = ?');
      values.push(role);
    }
    if (typeof isActive === 'boolean') {
      updates.push('is_active = ?');
      values.push(isActive ? 1 : 0);
    }
    if (updates.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Không có trường hợp lệ để cập nhật.');
    }
    values.push(req.params.id);
    const [result] = await pool.query<ResultSetHeader>(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, values);
    if (result.affectedRows === 0) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy người dùng.');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT id, email, full_name, role, is_active FROM users WHERE id = ?',
      [req.params.id]
    );
    sendSuccess(res, rows[0], 200, SERVICE_NAME);
  })
);

app.get(
  '/internal/users/:id',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT id, email, full_name, phone, role, is_active FROM users WHERE id = ?',
      [req.params.id]
    );
    if (rows.length === 0) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy người dùng.');
    }
    const r = rows[0];
    sendSuccess(
      res,
      { id: r.id, email: r.email, fullName: r.full_name, phone: r.phone, role: r.role, isActive: Boolean(r.is_active) },
      200,
      SERVICE_NAME
    );
  })
);

app.use(createErrorHandler(SERVICE_NAME));

async function bootstrap() {
  pool = await initMysqlPool(getMysqlConfig('auth_db'), SERVICE_NAME);
  await initAuthDb(pool);
  app.listen(PORT, () => {
    console.log(`[${SERVICE_NAME}] Listening on http://localhost:${PORT} (MySQL: auth_db)`);
  });
}

bootstrap().catch((err) => {
  console.error(`[${SERVICE_NAME}] Fatal startup error:`, err);
  process.exit(1);
});
