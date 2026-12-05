import crypto from 'crypto';
import type { Pool, RowDataPacket } from '@technova/shared';

export async function initProductDb(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS categories (
      id CHAR(36) PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      slug VARCHAR(140) NOT NULL UNIQUE,
      description TEXT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS products (
      id CHAR(36) PRIMARY KEY,
      category_id CHAR(36) NOT NULL,
      name VARCHAR(200) NOT NULL,
      slug VARCHAR(220) NOT NULL UNIQUE,
      brand VARCHAR(100) NOT NULL,
      short_description TEXT NULL,
      description TEXT NULL,
      thumbnail_url TEXT NULL,
      specs LONGTEXT NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_products_category (category_id),
      CONSTRAINT fk_product_category FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS product_variants (
      id CHAR(36) PRIMARY KEY,
      product_id CHAR(36) NOT NULL,
      sku_code VARCHAR(80) NOT NULL UNIQUE,
      variant_name VARCHAR(160) NOT NULL,
      color VARCHAR(60) NULL,
      storage VARCHAR(60) NULL,
      price BIGINT NOT NULL,
      compare_at_price BIGINT NULL,
      image_url TEXT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_variants_product (product_id),
      CONSTRAINT fk_variant_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS product_reviews (
      id CHAR(36) PRIMARY KEY,
      product_id CHAR(36) NOT NULL,
      user_id CHAR(36) NOT NULL,
      user_name VARCHAR(150) NOT NULL,
      rating INT NOT NULL,
      comment TEXT NOT NULL,
      verified_purchase TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_review_product_user (product_id, user_id),
      INDEX idx_reviews_product (product_id),
      CONSTRAINT fk_review_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  // Auto-fix broken iPhone 16 Pro Max thumbnail URL on existing databases (TiDB / XAMPP)
  await pool.query(
    `UPDATE products SET thumbnail_url = ? WHERE thumbnail_url LIKE '%1695048133142%'`,
    ['https://images.unsplash.com/photo-1592750475338-74b7b21085ab?auto=format&fit=crop&w=900&q=80']
  );

  const [rows] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM categories');
  if (Number(rows[0].cnt) > 0) return;

  await pool.query(`
    INSERT IGNORE INTO categories (id, name, slug, description) VALUES
      ('22222222-2222-4222-8222-222222222201', 'Điện thoại', 'dien-thoai', 'Smartphone flagship chính hãng Apple, Samsung'),
      ('22222222-2222-4222-8222-222222222202', 'Laptop', 'laptop', 'Laptop mỏng nhẹ, lập trình và gaming hiệu năng cao'),
      ('22222222-2222-4222-8222-222222222203', 'Máy tính bảng', 'may-tinh-bang', 'Tablet màn hình OLED phục vụ học tập và sáng tạo'),
      ('22222222-2222-4222-8222-222222222204', 'Âm thanh', 'am-thanh', 'Tai nghe chống ồn chủ động ANC và âm thanh Hi-Res'),
      ('22222222-2222-4222-8222-222222222205', 'Phụ kiện', 'phu-kien', 'Bàn phím cơ, chuột công thái học và củ sạc GaN');
  `);

  const seedProducts: Array<[string, string, string, string, string, string, string, string, Record<string, string>]> = [
    [
      '22222222-3333-4222-8222-222222222201',
      '22222222-2222-4222-8222-222222222201',
      'iPhone 16 Pro Max',
      'iphone-16-pro-max',
      'Apple',
      'Chip A18 Pro, khung Titan siêu bền, camera Telephoto 5x và nút Camera Control.',
      'iPhone 16 Pro Max sở hữu màn hình Super Retina XDR 6.9 inch 120Hz, chip A18 Pro 3nm tối ưu Apple Intelligence, quay video 4K 120fps Dolby Vision cùng thời lượng pin tốt nhất từ trước tới nay trên iPhone.',
      'https://images.unsplash.com/photo-1592750475338-74b7b21085ab?auto=format&fit=crop&w=900&q=80',
      { screen: '6.9 inch OLED 120Hz', chip: 'Apple A18 Pro', camera: '48MP + 48MP + 12MP 5x', battery: '4685 mAh' },
    ],
    [
      '22222222-3333-4222-8222-222222222202',
      '22222222-2222-4222-8222-222222222201',
      'Samsung Galaxy S25 Ultra',
      'samsung-galaxy-s25-ultra',
      'Samsung',
      'Snapdragon 8 Elite for Galaxy, bút S-Pen tích hợp, camera 200MP và Galaxy AI.',
      'Galaxy S25 Ultra kết hợp khung viền Titan bo cong tinh tế, màn hình chống phản chiếu Gorilla Armor 2 và hệ thống camera 200MP zoom quang học ấn tượng.',
      'https://images.unsplash.com/photo-1610945265064-0e34e5519bbf?auto=format&fit=crop&w=900&q=80',
      { screen: '6.9 inch Dynamic AMOLED 2X', chip: 'Snapdragon 8 Elite', camera: '200MP + 50MP + 50MP + 10MP', battery: '5000 mAh' },
    ],
    [
      '22222222-3333-4222-8222-222222222203',
      '22222222-2222-4222-8222-222222222202',
      'MacBook Air 13 inch M3',
      'macbook-air-13-m3',
      'Apple',
      'Siêu mỏng nhẹ 1.24kg, chip Apple M3 8-core, RAM 16GB tiêu chuẩn, pin 18 giờ.',
      'MacBook Air M3 đáp ứng mượt mà từ lập trình full-stack đến thiết kế đồ họa nhẹ với thiết kế không quạt hoàn toàn yên tĩnh.',
      'https://images.unsplash.com/photo-1517336714731-489689fd1ca8?auto=format&fit=crop&w=900&q=80',
      { screen: '13.6 inch Liquid Retina', chip: 'Apple M3', ram: '16GB Unified', weight: '1.24 kg' },
    ],
    [
      '22222222-3333-4222-8222-222222222204',
      '22222222-2222-4222-8222-222222222202',
      'ASUS ROG Zephyrus G14 OLED',
      'asus-rog-zephyrus-g14-oled',
      'ASUS',
      'Ryzen 9 8945HS, RTX 4060 8GB, màn hình ROG Nebula OLED 3K 120Hz.',
      'Thiết kế nhôm CNC nguyên khối sang trọng chỉ 1.5kg nhưng mang trong mình sức mạnh đồ họa RTX 4060 phục vụ cả lập trình AI, đồ họa 3D lẫn gaming AAA.',
      'https://images.unsplash.com/photo-1603302576837-37561b2e2302?auto=format&fit=crop&w=900&q=80',
      { screen: '14 inch 3K OLED 120Hz', cpu: 'AMD Ryzen 9 8945HS', gpu: 'NVIDIA RTX 4060 8GB', ram: '16GB LPDDR5X' },
    ],
    [
      '22222222-3333-4222-8222-222222222205',
      '22222222-2222-4222-8222-222222222203',
      'iPad Pro 11 inch M4',
      'ipad-pro-11-m4',
      'Apple',
      'Màn hình Ultra Retina XDR Tandem OLED, chip Apple M4 siêu mỏng 5.3mm.',
      'Chiếc máy tính bảng mỏng nhất lịch sử Apple với sức mạnh vượt trội từ chip M4, hỗ trợ Apple Pencil Pro cho ghi chú, thiết kế và dựng phim di động.',
      'https://images.unsplash.com/photo-1544244015-0df4b3ffc6b0?auto=format&fit=crop&w=900&q=80',
      { screen: '11 inch Tandem OLED 120Hz', chip: 'Apple M4', thickness: '5.3 mm', port: 'Thunderbolt / USB 4' },
    ],
    [
      '22222222-3333-4222-8222-222222222206',
      '22222222-2222-4222-8222-222222222204',
      'Apple AirPods Pro 2 (USB-C)',
      'apple-airpods-pro-2-usbc',
      'Apple',
      'Chip H2, chống ồn chủ động ANC gấp 2 lần, chế độ Xuyên Âm Thích Ứng.',
      'AirPods Pro 2 mang lại trải nghiệm âm thanh không gian cá nhân hóa, hộp sạc MagSafe cổng USB-C chuẩn kháng bụi nước IP54.',
      'https://images.unsplash.com/photo-1606220945770-b5b6c2c55bf1?auto=format&fit=crop&w=900&q=80',
      { chip: 'Apple H2', anc: 'Active Noise Cancellation', battery: '6h + 30h hộp sạc', waterproof: 'IP54' },
    ],
    [
      '22222222-3333-4222-8222-222222222207',
      '22222222-2222-4222-8222-222222222204',
      'Sony WH-1000XM5',
      'sony-wh-1000xm5',
      'Sony',
      'Tai nghe chụp tai chống ồn hàng đầu với 8 micro, hỗ trợ LDAC Hi-Res Audio.',
      'Sony WH-1000XM5 dùng 2 bộ xử lý QN1 & V1 cho khả năng khử ồn ấn tượng, đệm tai da mềm siêu nhẹ, pin 30 giờ liên tục.',
      'https://images.unsplash.com/photo-1618366712010-f4ae9c647dcb?auto=format&fit=crop&w=900&q=80',
      { driver: '30mm Carbon Fiber', codec: 'LDAC / AAC / SBC', battery: '30 giờ (ANC ON)', weight: '250g' },
    ],
    [
      '22222222-3333-4222-8222-222222222208',
      '22222222-2222-4222-8222-222222222205',
      'Bàn phím cơ Keychron K2 Pro',
      'keychron-k2-pro',
      'Keychron',
      'Layout 75%, QMK/VIA custom phím, Hot-swap, kết nối Bluetooth 5.1 & Type-C.',
      'Bàn phím cơ không dây tiêu chuẩn cho lập trình viên với keycap PBT double-shot, tương thích hoàn hảo cả macOS lẫn Windows.',
      'https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=900&q=80',
      { layout: '75% (84 phím)', switch: 'Keychron K Pro Brown', connection: 'Bluetooth 5.1 / USB-C', battery: '4000 mAh' },
    ],
    [
      '22222222-3333-4222-8222-222222222209',
      '22222222-2222-4222-8222-222222222205',
      'Chuột Logitech MX Master 3S',
      'logitech-mx-master-3s',
      'Logitech',
      'Cảm biến 8000 DPI dùng trên mặt kính, click siêu êm Quiet Click, con lăn MagSpeed.',
      'Chuột công thái học quốc dân hỗ trợ kết nối 3 thiết bị cùng lúc, sạc nhanh USB-C 1 phút dùng 3 giờ.',
      'https://images.unsplash.com/photo-1527864550417-7fd91fc51a46?auto=format&fit=crop&w=900&q=80',
      { dpi: '8000 DPI Darkfield', buttons: '7 nút tùy biến', connection: 'Bluetooth / Logi Bolt', battery: '70 ngày' },
    ],
    [
      '22222222-3333-4222-8222-222222222210',
      '22222222-2222-4222-8222-222222222205',
      'Sạc nhanh Anker Prime 100W GaN',
      'anker-prime-100w-gan',
      'Anker',
      '3 cổng (2 USB-C + 1 USB-A), công suất 100W sạc đồng thời MacBook & iPhone.',
      'Công nghệ GaNPrime thế hệ mới nhỏ gọn hơn 43% so với sạc 96W gốc, tích hợp ActiveShield 2.0 kiểm soát nhiệt độ.',
      'https://images.unsplash.com/photo-1583863788434-e58a36330cf0?auto=format&fit=crop&w=900&q=80',
      { power: '100W Max PD 3.0', ports: '2x USB-C, 1x USB-A', tech: 'GaNPrime + ActiveShield 2.0', weight: '183g' },
    ],
  ];

  for (const [id, categoryId, name, slug, brand, shortDesc, desc, thumb, specs] of seedProducts) {
    await pool.query(
      `INSERT IGNORE INTO products (id, category_id, name, slug, brand, short_description, description, thumbnail_url, specs)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, categoryId, name, slug, brand, shortDesc, desc, thumb, JSON.stringify(specs)]
    );
  }

  await pool.query(`
    INSERT IGNORE INTO product_variants (id, product_id, sku_code, variant_name, color, storage, price, compare_at_price) VALUES
      ('33333333-3333-4333-8333-333333333301', '22222222-3333-4222-8222-222222222201', 'IP16PM-256-TITAN', 'Titan Sa Mạc - 256GB', 'Titan Sa Mạc', '256GB', 34990000, 36990000),
      ('33333333-3333-4333-8333-333333333302', '22222222-3333-4222-8222-222222222201', 'IP16PM-512-BLACK', 'Titan Đen - 512GB', 'Titan Đen', '512GB', 40990000, 42990000),
      ('33333333-3333-4333-8333-333333333303', '22222222-3333-4222-8222-222222222202', 'S25U-256-GRAY', 'Xám Titan - 256GB', 'Xám Titan', '256GB', 31990000, 33990000),
      ('33333333-3333-4333-8333-333333333304', '22222222-3333-4222-8222-222222222202', 'S25U-512-BLUE', 'Xanh Titan - 512GB', 'Xanh Titan', '512GB', 35990000, 37490000),
      ('33333333-3333-4333-8333-333333333305', '22222222-3333-4222-8222-222222222203', 'MBA-M3-16-256-MID', 'Midnight - 16GB/256GB', 'Midnight', '16GB / 256GB', 27490000, 29990000),
      ('33333333-3333-4333-8333-333333333306', '22222222-3333-4222-8222-222222222203', 'MBA-M3-16-512-STAR', 'Starlight - 16GB/512GB', 'Starlight', '16GB / 512GB', 32490000, 34990000),
      ('33333333-3333-4333-8333-333333333307', '22222222-3333-4222-8222-222222222204', 'ROG-G14-RTX4060', 'Trắng Platinum - 16GB/1TB', 'Trắng Platinum', '16GB / 1TB', 44990000, 47990000),
      ('33333333-3333-4333-8333-333333333308', '22222222-3333-4222-8222-222222222205', 'IPAD-M4-256-BLK', 'Đen Không Gian - 256GB WiFi', 'Đen Không Gian', '256GB WiFi', 28490000, 29990000),
      ('33333333-3333-4333-8333-333333333309', '22222222-3333-4222-8222-222222222205', 'IPAD-M4-512-SLV', 'Bạc - 512GB WiFi', 'Bạc', '512GB WiFi', 33990000, 35490000),
      ('33333333-3333-4333-8333-333333333310', '22222222-3333-4222-8222-222222222206', 'AIRPODS-PRO2-USBC', 'Trắng - USB-C', 'Trắng', 'Tiêu chuẩn', 5790000, 6190000),
      ('33333333-3333-4333-8333-333333333311', '22222222-3333-4222-8222-222222222207', 'SONY-XM5-BLK', 'Đen Matte', 'Đen', 'Tiêu chuẩn', 7490000, 8490000),
      ('33333333-3333-4333-8333-333333333312', '22222222-3333-4222-8222-222222222207', 'SONY-XM5-SLV', 'Bạc Platinum', 'Bạc', 'Tiêu chuẩn', 7490000, 8490000),
      ('33333333-3333-4333-8333-333333333313', '22222222-3333-4222-8222-222222222208', 'KEYCHRON-K2P-BRN', 'Brown Switch - LED RGB', 'Đen Xám', 'Brown Switch', 2490000, 2790000),
      ('33333333-3333-4333-8333-333333333314', '22222222-3333-4222-8222-222222222209', 'MX-MASTER-3S-GRP', 'Graphite - Quiet Click', 'Graphite', 'Tiêu chuẩn', 2390000, 2690000),
      ('33333333-3333-4333-8333-333333333315', '22222222-3333-4222-8222-222222222210', 'ANKER-100W-BLK', 'Đen - 100W GaN', 'Đen', '100W', 1490000, 1790000),
      ('33333333-3333-4333-8333-333333333316', '22222222-3333-4222-8222-222222222210', 'ANKER-100W-SLV', 'Bạc - 100W GaN', 'Bạc', '100W', 1490000, 1790000);
  `);

  await pool.query(
    `INSERT IGNORE INTO product_reviews (id, product_id, user_id, user_name, rating, comment, verified_purchase) VALUES
      (?, '22222222-3333-4222-8222-222222222201', '11111111-1111-4111-8111-111111111103', 'Nguyễn Minh Anh', 5, 'Máy nguyên seal chính hãng, màu Titan Sa Mạc bên ngoài cực kỳ sang, giao hàng rất nhanh!', 1),
      (?, '22222222-3333-4222-8222-222222222203', '11111111-1111-4111-8111-111111111103', 'Nguyễn Minh Anh', 5, 'MacBook Air M3 RAM 16GB chạy mượt mà, pin trâu cả ngày không cần mang sạc.', 1)`,
    [crypto.randomUUID(), crypto.randomUUID()]
  );

  console.log('[product-service] Seeded 5 categories, 10 tech products, 16 SKU variants (MySQL).');
}
