import crypto from 'crypto';
import type { Pool, RowDataPacket } from '@technova/shared';

export async function initInventoryDb(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS stock_items (
      sku_id CHAR(36) PRIMARY KEY,
      sku_code VARCHAR(80) NOT NULL UNIQUE,
      product_name VARCHAR(250) NOT NULL,
      available_qty INT NOT NULL DEFAULT 0,
      reserved_qty INT NOT NULL DEFAULT 0,
      low_stock_threshold INT NOT NULL DEFAULT 5,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS stock_reservations (
      id CHAR(36) PRIMARY KEY,
      order_ref VARCHAR(120) NOT NULL,
      items LONGTEXT NOT NULL,
      status ENUM('RESERVED', 'COMMITTED', 'RELEASED', 'EXPIRED', 'RETURNED') NOT NULL DEFAULT 'RESERVED',
      expires_at DATETIME NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_res_status_expires (status, expires_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS stock_movements (
      id CHAR(36) PRIMARY KEY,
      sku_id CHAR(36) NOT NULL,
      sku_code VARCHAR(80) NOT NULL,
      movement_type ENUM('IMPORT', 'ADJUST', 'RESERVE', 'COMMIT', 'RELEASE', 'EXPIRE', 'RETURN') NOT NULL,
      quantity_delta INT NOT NULL,
      reference_id VARCHAR(120) NULL,
      note TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_movements_sku (sku_id, created_at),
      CONSTRAINT fk_mov_stock FOREIGN KEY (sku_id) REFERENCES stock_items(sku_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  const [rows] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM stock_items');
  if (Number(rows[0].cnt) > 0) return;

  const seedItems: Array<[string, string, string, number, number]> = [
    ['33333333-3333-4333-8333-333333333301', 'IP16PM-256-TITAN', 'iPhone 16 Pro Max (Titan Sa Mạc - 256GB)', 25, 5],
    ['33333333-3333-4333-8333-333333333302', 'IP16PM-512-BLACK', 'iPhone 16 Pro Max (Titan Đen - 512GB)', 12, 5],
    ['33333333-3333-4333-8333-333333333303', 'S25U-256-GRAY', 'Samsung Galaxy S25 Ultra (Xám Titan - 256GB)', 18, 5],
    ['33333333-3333-4333-8333-333333333304', 'S25U-512-BLUE', 'Samsung Galaxy S25 Ultra (Xanh Titan - 512GB)', 3, 5],
    ['33333333-3333-4333-8333-333333333305', 'MBA-M3-16-256-MID', 'MacBook Air 13 inch M3 (Midnight - 16GB/256GB)', 15, 5],
    ['33333333-3333-4333-8333-333333333306', 'MBA-M3-16-512-STAR', 'MacBook Air 13 inch M3 (Starlight - 16GB/512GB)', 10, 5],
    ['33333333-3333-4333-8333-333333333307', 'ROG-G14-RTX4060', 'ASUS ROG Zephyrus G14 OLED (Trắng Platinum - 16GB/1TB)', 2, 5],
    ['33333333-3333-4333-8333-333333333308', 'IPAD-M4-256-BLK', 'iPad Pro 11 inch M4 (Đen Không Gian - 256GB WiFi)', 14, 5],
    ['33333333-3333-4333-8333-333333333309', 'IPAD-M4-512-SLV', 'iPad Pro 11 inch M4 (Bạc - 512GB WiFi)', 8, 5],
    ['33333333-3333-4333-8333-333333333310', 'AIRPODS-PRO2-USBC', 'Apple AirPods Pro 2 (USB-C) (Trắng)', 40, 10],
    ['33333333-3333-4333-8333-333333333311', 'SONY-XM5-BLK', 'Sony WH-1000XM5 (Đen Matte)', 20, 5],
    ['33333333-3333-4333-8333-333333333312', 'SONY-XM5-SLV', 'Sony WH-1000XM5 (Bạc Platinum)', 15, 5],
    ['33333333-3333-4333-8333-333333333313', 'KEYCHRON-K2P-BRN', 'Bàn phím cơ Keychron K2 Pro (Brown Switch - RGB)', 30, 8],
    ['33333333-3333-4333-8333-333333333314', 'MX-MASTER-3S-GRP', 'Chuột Logitech MX Master 3S (Graphite)', 35, 8],
    ['33333333-3333-4333-8333-333333333315', 'ANKER-100W-BLK', 'Sạc nhanh Anker Prime 100W GaN (Đen)', 50, 10],
    ['33333333-3333-4333-8333-333333333316', 'ANKER-100W-SLV', 'Sạc nhanh Anker Prime 100W GaN (Bạc)', 4, 10],
  ];

  for (const [skuId, skuCode, productName, qty, threshold] of seedItems) {
    await pool.query(
      `INSERT IGNORE INTO stock_items (sku_id, sku_code, product_name, available_qty, reserved_qty, low_stock_threshold)
       VALUES (?, ?, ?, ?, 0, ?)`,
      [skuId, skuCode, productName, qty, threshold]
    );
    await pool.query(
      `INSERT INTO stock_movements (id, sku_id, sku_code, movement_type, quantity_delta, reference_id, note)
       VALUES (?, ?, ?, 'IMPORT', ?, 'INIT-SEED-2026', 'Khởi tạo tồn kho đầu kỳ TechNova Store')`,
      [crypto.randomUUID(), skuId, skuCode, qty]
    );
  }

  console.log('[inventory-service] Seeded inventory for 16 SKU variants (MySQL).');
}
