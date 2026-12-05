import crypto from 'crypto';
import type { Pool, RowDataPacket } from '@technova/shared';

export async function initOrderDb(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cart_items (
      id CHAR(36) PRIMARY KEY,
      user_id CHAR(36) NOT NULL,
      sku_id CHAR(36) NOT NULL,
      quantity INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cart_user_sku (user_id, sku_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS orders (
      id CHAR(36) PRIMARY KEY,
      order_code VARCHAR(40) NOT NULL UNIQUE,
      user_id CHAR(36) NOT NULL,
      customer_email VARCHAR(255) NULL,
      customer_name VARCHAR(150) NULL,
      shipping_address LONGTEXT NOT NULL,
      status ENUM('PENDING_PAYMENT', 'CONFIRMED', 'PACKING', 'SHIPPING', 'DELIVERED', 'CANCELLED', 'REFUNDED') NOT NULL DEFAULT 'PENDING_PAYMENT',
      payment_method ENUM('COD', 'SANDBOX_MOCK', 'SANDBOX_VNPAY') NOT NULL,
      payment_status ENUM('PENDING', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED') NOT NULL DEFAULT 'PENDING',
      payment_id CHAR(36) NULL,
      subtotal BIGINT NOT NULL,
      shipping_fee BIGINT NOT NULL DEFAULT 0,
      discount_amount BIGINT NOT NULL DEFAULT 0,
      total_amount BIGINT NOT NULL,
      voucher_code VARCHAR(50) NULL,
      voucher_reservation_id CHAR(36) NULL,
      inventory_reservation_id CHAR(36) NULL,
      note TEXT NULL,
      cancel_reason TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_orders_user (user_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS order_items (
      id CHAR(36) PRIMARY KEY,
      order_id CHAR(36) NOT NULL,
      product_id CHAR(36) NOT NULL,
      sku_id CHAR(36) NOT NULL,
      sku_code VARCHAR(80) NOT NULL,
      product_name VARCHAR(250) NOT NULL,
      variant_name VARCHAR(160) NOT NULL,
      thumbnail_url TEXT NULL,
      unit_price BIGINT NOT NULL,
      quantity INT NOT NULL,
      line_total BIGINT NOT NULL,
      INDEX idx_order_items_order (order_id),
      CONSTRAINT fk_item_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS order_status_history (
      id CHAR(36) PRIMARY KEY,
      order_id CHAR(36) NOT NULL,
      status VARCHAR(30) NOT NULL,
      note TEXT NULL,
      actor VARCHAR(100) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_order_history_order (order_id, created_at),
      CONSTRAINT fk_hist_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      idem_key VARCHAR(120) PRIMARY KEY,
      user_id CHAR(36) NOT NULL,
      order_id CHAR(36) NOT NULL,
      response_payload LONGTEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  // Auto-fix broken iPhone 16 Pro Max thumbnail URL on existing order_items
  await pool.query(
    `UPDATE order_items SET thumbnail_url = ? WHERE thumbnail_url LIKE '%1695048133142%'`,
    ['https://images.unsplash.com/photo-1592750475338-74b7b21085ab?auto=format&fit=crop&w=900&q=80']
  );

  const [rows] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM orders');
  if (Number(rows[0].cnt) > 0) return;

  const sampleAddress = JSON.stringify({
    recipientName: 'Nguyễn Minh Anh',
    phone: '0909888777',
    province: 'Hà Nội',
    district: 'Hà Đông',
    ward: 'Mộ Lao',
    streetAddress: '96A Trần Phú (Học viện PTIT)',
  });

  await pool.query(
    `INSERT IGNORE INTO orders (id, order_code, user_id, customer_email, customer_name, shipping_address, status, payment_method, payment_status, subtotal, shipping_fee, discount_amount, total_amount, voucher_code, created_at, updated_at)
     VALUES
       ('44444444-4444-4444-8444-444444444401', 'TN-20261127-1001', '11111111-1111-4111-8111-111111111103', 'customer@technova.vn', 'Nguyễn Minh Anh', ?, 'DELIVERED', 'SANDBOX_MOCK', 'PAID', 34990000, 0, 500000, 34490000, 'TECH500K', DATE_SUB(NOW(), INTERVAL 5 DAY), DATE_SUB(NOW(), INTERVAL 3 DAY)),
       ('44444444-4444-4444-8444-444444444402', 'TN-20261129-1002', '11111111-1111-4111-8111-111111111103', 'customer@technova.vn', 'Nguyễn Minh Anh', ?, 'DELIVERED', 'SANDBOX_MOCK', 'PAID', 27490000, 0, 500000, 26990000, 'WELCOME10', DATE_SUB(NOW(), INTERVAL 3 DAY), DATE_SUB(NOW(), INTERVAL 1 DAY)),
       ('44444444-4444-4444-8444-444444444403', 'TN-20261201-1003', '11111111-1111-4111-8111-111111111103', 'customer@technova.vn', 'Nguyễn Minh Anh', ?, 'SHIPPING', 'COD', 'PENDING', 8180000, 0, 0, 8180000, NULL, DATE_SUB(NOW(), INTERVAL 1 DAY), DATE_SUB(NOW(), INTERVAL 12 HOUR)),
       ('44444444-4444-4444-8444-444444444404', 'TN-20261202-1004', '11111111-1111-4111-8111-111111111103', 'customer@technova.vn', 'Nguyễn Minh Anh', ?, 'CONFIRMED', 'SANDBOX_MOCK', 'PAID', 7490000, 0, 0, 7490000, NULL, DATE_SUB(NOW(), INTERVAL 3 HOUR), DATE_SUB(NOW(), INTERVAL 2 HOUR))`,
    [sampleAddress, sampleAddress, sampleAddress, sampleAddress]
  );

  const itemsSeed = [
    ['44444444-4444-4444-8444-444444444401', '22222222-3333-4222-8222-222222222201', '33333333-3333-4333-8333-333333333301', 'IP16PM-256-TITAN', 'iPhone 16 Pro Max', 'Titan Sa Mạc - 256GB', 'https://images.unsplash.com/photo-1592750475338-74b7b21085ab?auto=format&fit=crop&w=900&q=80', 34990000, 1, 34990000],
    ['44444444-4444-4444-8444-444444444402', '22222222-3333-4222-8222-222222222203', '33333333-3333-4333-8333-333333333305', 'MBA-M3-16-256-MID', 'MacBook Air 13 inch M3', 'Midnight - 16GB/256GB', 'https://images.unsplash.com/photo-1517336714731-489689fd1ca8?auto=format&fit=crop&w=900&q=80', 27490000, 1, 27490000],
    ['44444444-4444-4444-8444-444444444403', '22222222-3333-4222-8222-222222222206', '33333333-3333-4333-8333-333333333310', 'AIRPODS-PRO2-USBC', 'Apple AirPods Pro 2 (USB-C)', 'Trắng - USB-C', 'https://images.unsplash.com/photo-1606220945770-b5b6c2c55bf1?auto=format&fit=crop&w=900&q=80', 5790000, 1, 5790000],
    ['44444444-4444-4444-8444-444444444403', '22222222-3333-4222-8222-222222222209', '33333333-3333-4333-8333-333333333314', 'MX-MASTER-3S-GRP', 'Chuột Logitech MX Master 3S', 'Graphite - Quiet Click', 'https://images.unsplash.com/photo-1527864550417-7fd91fc51a46?auto=format&fit=crop&w=900&q=80', 2390000, 1, 2390000],
    ['44444444-4444-4444-8444-444444444404', '22222222-3333-4222-8222-222222222207', '33333333-3333-4333-8333-333333333311', 'SONY-XM5-BLK', 'Sony WH-1000XM5', 'Đen Matte', 'https://images.unsplash.com/photo-1618366712010-f4ae9c647dcb?auto=format&fit=crop&w=900&q=80', 7490000, 1, 7490000],
  ];

  for (const row of itemsSeed) {
    await pool.query(
      `INSERT INTO order_items (id, order_id, product_id, sku_id, sku_code, product_name, variant_name, thumbnail_url, unit_price, quantity, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), ...row]
    );
  }

  const historySeed: Array<[string, string, string, string, number]> = [
    ['44444444-4444-4444-8444-444444444401', 'CONFIRMED', 'Thanh toán trực tuyến thành công', 'payment-service', 120],
    ['44444444-4444-4444-8444-444444444401', 'SHIPPING', 'Bàn giao đơn vị vận chuyển', 'staff@technova.vn', 96],
    ['44444444-4444-4444-8444-444444444401', 'DELIVERED', 'Giao hàng thành công', 'staff@technova.vn', 72],
    ['44444444-4444-4444-8444-444444444402', 'CONFIRMED', 'Thanh toán trực tuyến thành công', 'payment-service', 72],
    ['44444444-4444-4444-8444-444444444402', 'DELIVERED', 'Giao hàng thành công', 'staff@technova.vn', 24],
    ['44444444-4444-4444-8444-444444444403', 'CONFIRMED', 'Đặt hàng COD thành công', 'order-service', 24],
    ['44444444-4444-4444-8444-444444444403', 'SHIPPING', 'Đang giao hàng tới khách', 'staff@technova.vn', 12],
    ['44444444-4444-4444-8444-444444444404', 'CONFIRMED', 'Thanh toán trực tuyến thành công', 'payment-service', 3],
  ];

  for (const [orderId, status, note, actor, hoursAgo] of historySeed) {
    await pool.query(
      `INSERT INTO order_status_history (id, order_id, status, note, actor, created_at)
       VALUES (?, ?, ?, ?, ?, DATE_SUB(NOW(), INTERVAL ? HOUR))`,
      [crypto.randomUUID(), orderId, status, note, actor, hoursAgo]
    );
  }

  console.log('[order-service] Seeded 4 sample historical orders (MySQL).');
}
