import bcrypt from 'bcryptjs';
import type { Pool, RowDataPacket } from '@technova/shared';

export async function initAuthDb(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id CHAR(36) PRIMARY KEY,
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      full_name VARCHAR(150) NOT NULL,
      phone VARCHAR(30) NULL,
      role ENUM('CUSTOMER', 'STAFF', 'ADMIN') NOT NULL DEFAULT 'CUSTOMER',
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id CHAR(36) PRIMARY KEY,
      user_id CHAR(36) NOT NULL,
      token_hash VARCHAR(255) NOT NULL,
      expires_at DATETIME NOT NULL,
      revoked TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_refresh_tokens_user_id (user_id),
      CONSTRAINT fk_refresh_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS addresses (
      id CHAR(36) PRIMARY KEY,
      user_id CHAR(36) NOT NULL,
      recipient_name VARCHAR(150) NOT NULL,
      phone VARCHAR(30) NOT NULL,
      province VARCHAR(100) NOT NULL,
      district VARCHAR(100) NOT NULL,
      ward VARCHAR(100) NOT NULL,
      street_address TEXT NOT NULL,
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_addresses_user_id (user_id),
      CONSTRAINT fk_address_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  const [rows] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM users');
  if (Number(rows[0].cnt) === 0) {
    const adminHash = await bcrypt.hash('Admin@123', 10);
    const staffHash = await bcrypt.hash('Staff@123', 10);
    const customerHash = await bcrypt.hash('Customer@123', 10);

    await pool.query(
      `INSERT IGNORE INTO users (id, email, password_hash, full_name, phone, role)
       VALUES
         ('11111111-1111-4111-8111-111111111101', 'admin@technova.vn', ?, 'Quản trị TechNova', '0901000001', 'ADMIN'),
         ('11111111-1111-4111-8111-111111111102', 'staff@technova.vn', ?, 'Nhân viên Kho & Đơn', '0901000002', 'STAFF'),
         ('11111111-1111-4111-8111-111111111103', 'customer@technova.vn', ?, 'Nguyễn Minh Anh', '0909888777', 'CUSTOMER')`,
      [adminHash, staffHash, customerHash]
    );

    await pool.query(`
      INSERT IGNORE INTO addresses (id, user_id, recipient_name, phone, province, district, ward, street_address, is_default)
      VALUES
        ('11111111-2222-4111-8111-111111111101', '11111111-1111-4111-8111-111111111103', 'Nguyễn Minh Anh', '0909888777', 'Hà Nội', 'Hà Đông', 'Mộ Lao', '96A Trần Phú (Học viện PTIT)', 1),
        ('11111111-2222-4111-8111-111111111102', '11111111-1111-4111-8111-111111111103', 'Nguyễn Minh Anh (Văn phòng)', '0909888777', 'Hà Nội', 'Cầu Giấy', 'Dịch Vọng Hậu', 'Tòa nhà TechTower, 18 Duy Tân', 0)
    `);
    console.log('[auth-service] Seeded 3 default users and 2 customer addresses (MySQL).');
  }
}
