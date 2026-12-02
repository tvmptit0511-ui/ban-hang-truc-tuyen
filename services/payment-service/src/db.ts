import type { Pool, RowDataPacket } from '@technova/shared';

export async function initPaymentDb(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payments (
      id CHAR(36) PRIMARY KEY,
      order_id CHAR(36) NOT NULL,
      order_code VARCHAR(40) NOT NULL,
      user_id CHAR(36) NOT NULL,
      amount BIGINT NOT NULL,
      method ENUM('COD', 'SANDBOX_MOCK', 'SANDBOX_VNPAY') NOT NULL,
      provider VARCHAR(60) NOT NULL,
      transaction_ref VARCHAR(100) NOT NULL UNIQUE,
      status ENUM('PENDING', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED') NOT NULL DEFAULT 'PENDING',
      paid_at DATETIME NULL,
      refunded_at DATETIME NULL,
      failure_reason TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_payments_order (order_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS payment_logs (
      id CHAR(36) PRIMARY KEY,
      payment_id CHAR(36) NOT NULL,
      event_type VARCHAR(50) NOT NULL,
      payload LONGTEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_payment_logs_pid (payment_id, created_at),
      CONSTRAINT fk_log_payment FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  const [rows] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM payments');
  if (Number(rows[0].cnt) > 0) return;

  await pool.query(`
    INSERT IGNORE INTO payments (id, order_id, order_code, user_id, amount, method, provider, transaction_ref, status, paid_at, created_at)
    VALUES
      ('55555555-5555-4555-8555-555555555501', '44444444-4444-4444-8444-444444444401', 'TN-20261127-1001', '11111111-1111-4111-8111-111111111103', 34490000, 'SANDBOX_MOCK', 'TechNova SandboxPay', 'PAY-20261127-0001', 'PAID', DATE_SUB(NOW(), INTERVAL 5 DAY), DATE_SUB(NOW(), INTERVAL 5 DAY)),
      ('55555555-5555-4555-8555-555555555502', '44444444-4444-4444-8444-444444444402', 'TN-20261129-1002', '11111111-1111-4111-8111-111111111103', 26990000, 'SANDBOX_MOCK', 'TechNova SandboxPay', 'PAY-20261129-0002', 'PAID', DATE_SUB(NOW(), INTERVAL 3 DAY), DATE_SUB(NOW(), INTERVAL 3 DAY)),
      ('55555555-5555-4555-8555-555555555503', '44444444-4444-4444-8444-444444444403', 'TN-20261201-1003', '11111111-1111-4111-8111-111111111103', 8180000, 'COD', 'Thanh toán khi nhận hàng', 'PAY-20261201-0003', 'PENDING', NULL, DATE_SUB(NOW(), INTERVAL 1 DAY)),
      ('55555555-5555-4555-8555-555555555504', '44444444-4444-4444-8444-444444444404', 'TN-20261202-1004', '11111111-1111-4111-8111-111111111103', 7490000, 'SANDBOX_MOCK', 'TechNova SandboxPay', 'PAY-20261202-0004', 'PAID', DATE_SUB(NOW(), INTERVAL 3 HOUR), DATE_SUB(NOW(), INTERVAL 3 HOUR));
  `);

  console.log('[payment-service] Seeded 4 sample payment records (MySQL).');
}
