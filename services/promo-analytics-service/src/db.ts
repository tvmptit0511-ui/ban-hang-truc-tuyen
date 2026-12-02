import crypto from 'crypto';
import type { Pool, RowDataPacket } from '@technova/shared';

export async function initPromoDb(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS vouchers (
      id CHAR(36) PRIMARY KEY,
      code VARCHAR(50) NOT NULL UNIQUE,
      title VARCHAR(180) NOT NULL,
      discount_type ENUM('PERCENT', 'FIXED') NOT NULL,
      discount_value BIGINT NOT NULL,
      max_discount BIGINT NULL,
      min_order_value BIGINT NOT NULL DEFAULT 0,
      usage_limit INT NOT NULL DEFAULT 100,
      used_count INT NOT NULL DEFAULT 0,
      starts_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS voucher_usages (
      id CHAR(36) PRIMARY KEY,
      voucher_id CHAR(36) NOT NULL,
      voucher_code VARCHAR(50) NOT NULL,
      user_id CHAR(36) NOT NULL,
      order_ref VARCHAR(120) NOT NULL,
      discount_amount BIGINT NOT NULL,
      status ENUM('RESERVED', 'COMMITTED', 'RELEASED') NOT NULL DEFAULT 'RESERVED',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_usage_voucher (voucher_id),
      CONSTRAINT fk_usage_voucher FOREIGN KEY (voucher_id) REFERENCES vouchers(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS notifications (
      id CHAR(36) PRIMARY KEY,
      user_id CHAR(36) NOT NULL,
      type VARCHAR(50) NOT NULL,
      title VARCHAR(200) NOT NULL,
      message TEXT NOT NULL,
      is_read TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_notifications_user (user_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  const [rows] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM vouchers');
  if (Number(rows[0].cnt) > 0) return;

  await pool.query(
    `INSERT IGNORE INTO vouchers (id, code, title, discount_type, discount_value, max_discount, min_order_value, usage_limit, used_count, starts_at, expires_at, is_active)
     VALUES
       (?, 'WELCOME10', 'Giảm 10% (tối đa 500.000đ) cho đơn từ 1.000.000đ', 'PERCENT', 10, 500000, 1000000, 200, 1, DATE_SUB(NOW(), INTERVAL 30 DAY), DATE_ADD(NOW(), INTERVAL 180 DAY), 1),
       (?, 'TECH500K', 'Giảm thẳng 500.000đ cho đơn công nghệ từ 10.000.000đ', 'FIXED', 500000, NULL, 10000000, 100, 1, DATE_SUB(NOW(), INTERVAL 30 DAY), DATE_ADD(NOW(), INTERVAL 180 DAY), 1),
       (?, 'FREESHIP', 'Hỗ trợ 30.000đ phí vận chuyển cho mọi đơn hàng', 'FIXED', 30000, NULL, 0, 500, 0, DATE_SUB(NOW(), INTERVAL 30 DAY), DATE_ADD(NOW(), INTERVAL 180 DAY), 1)`,
    [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
  );

  await pool.query(
    `INSERT INTO notifications (id, user_id, type, title, message, is_read, created_at)
     VALUES
       (?, '11111111-1111-4111-8111-111111111103', 'ORDER_DELIVERED', 'Đơn hàng #TN-20261127-1001 đã giao thành công', 'Cảm ơn bạn đã mua iPhone 16 Pro Max tại TechNova Store! Hãy để lại đánh giá sản phẩm nhé.', 1, DATE_SUB(NOW(), INTERVAL 3 DAY)),
       (?, '11111111-1111-4111-8111-111111111103', 'PAYMENT_SUCCESS', 'Thanh toán thành công đơn #TN-20261202-1004', 'Hệ thống đã xác nhận thanh toán 7.490.000đ cho tai nghe Sony WH-1000XM5.', 0, DATE_SUB(NOW(), INTERVAL 3 HOUR)),
       (?, '11111111-1111-4111-8111-111111111101', 'LOW_STOCK_ALERT', 'Cảnh báo tồn kho thấp: ROG-G14-RTX4060', 'ASUS ROG Zephyrus G14 OLED chỉ còn 2 chiếc trong kho (ngưỡng cảnh báo: 5).', 0, DATE_SUB(NOW(), INTERVAL 2 HOUR))`,
    [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
  );

  console.log('[promo-analytics-service] Seeded 3 vouchers and sample notifications (MySQL).');
}
