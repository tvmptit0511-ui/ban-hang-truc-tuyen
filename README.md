# TechNova Store — Hệ Thống Quản Lý Bán Hàng & Đặt Hàng Trực Tuyến (SOA)

> **Đồ án môn học:** Phát triển Phần mềm Hướng Dịch vụ (SOA) — **Đề tài 01**  
> **Kiến trúc:** API Gateway + 6 Dịch vụ nghiệp vụ độc lập (**Database-per-Service trên MySQL/XAMPP**) + Web Frontend (Storefront & Admin Portal)

---

## 1. Kiến Trúc & Danh Sách Dịch Vụ

| Thành phần | Thư mục | Port | Database MySQL riêng |
| :--- | :--- | :---: | :--- |
| **Web Frontend (React + Vite)** | `frontend/` | `5173` (XAMPP) / `3000` (Docker) | — |
| **API Gateway + Swagger UI** | `gateway/` | `8000` | — |
| **1. Auth & User Service** | `services/auth-service/` | `4001` | `auth_db` |
| **2. Product & Catalog Service** | `services/product-service/` | `4002` | `product_db` |
| **3. Inventory Service** | `services/inventory-service/` | `4003` | `inventory_db` |
| **4. Order & Cart Service** | `services/order-service/` | `4004` | `order_db` |
| **5. Payment Service** | `services/payment-service/` | `4005` | `payment_db` |
| **6. Promo, Analytics & Notify** | `services/promo-analytics-service/` | `4006` | `promo_notify_db` |

---

## 2. Hướng Dẫn Chạy Bằng XAMPP (Khuyên Dùng Trên Windows)

### Bước 1: Bật MySQL trên XAMPP
1. Mở **XAMPP Control Panel** và bấm **Start** cho **MySQL** (cổng mặc định `3306`, user `root`, mật khẩu rỗng).
2. *(Tùy chọn)* Bật thêm **Apache** nếu muốn mở **phpMyAdmin** (`http://localhost/phpmyadmin`) để xem trực quan 6 database độc lập.

### Bước 2: Cài đặt & Khởi chạy toàn bộ hệ thống (1 lệnh duy nhất)
```powershell
# Cài đặt thư viện (chỉ cần làm 1 lần đầu)
npm install --ignore-scripts

# Biên dịch toàn bộ 6 services + API Gateway
npm run build:backend

# Chạy đồng thời cả 6 dịch vụ + API Gateway + Frontend
npm run start:all
```

> Khi khởi chạy, mỗi dịch vụ sẽ **tự động tạo database riêng** (`auth_db`, `product_db`, `inventory_db`, `order_db`, `payment_db`, `promo_notify_db`), tạo bảng và nạp sẵn dữ liệu mẫu (Seed Data) — không cần import SQL thủ công!

*(Nếu MySQL XAMPP của bạn có đặt mật khẩu hoặc đổi port, tạo file `.env` từ `.env.example` và sửa `MYSQL_PORT` / `MYSQL_PASSWORD`.)*

### Truy cập hệ thống
- **Website Cửa hàng & Quản trị:** http://localhost:5173
- **API Gateway:** http://localhost:8000
- **Tài liệu API sống (Swagger UI):** http://localhost:8000/docs
- **Giám sát sức khỏe 6 dịch vụ:** http://localhost:8000/health/services
- **phpMyAdmin (xem 6 DB tách biệt):** http://localhost/phpmyadmin

### Tùy chọn Deploy Database lên Aiven Cloud MySQL
Hệ thống đã hỗ trợ sẵn kết nối **SSL** và giới hạn connection pool cho **Aiven MySQL Free Tier**:
1. Tạo service **MySQL** trên Aiven Console và lấy `Host`, `Port`, `User (avnadmin)`, `Password`.
2. Điền vào file `.env`:
   ```env
   MYSQL_HOST=mysql-xxxx.aivencloud.com
   MYSQL_PORT=12345
   MYSQL_USER=avnadmin
   MYSQL_PASSWORD=mat_khau_aiven
   MYSQL_SSL=true
   MYSQL_CONNECTION_LIMIT=4
   ```
3. Chạy `npm run start:all` — cả 6 dịch vụ sẽ tự kết nối SSL lên Aiven, tự tạo đủ 6 database và nạp sẵn dữ liệu mẫu.

---

## 3. Tài Khoản Demo & Mã Giảm Giá Có Sẵn

| Vai trò | Email | Mật khẩu | Quyền hạn |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@technova.vn` | `Admin@123` | Toàn quyền quản trị (Dashboard doanh thu, sản phẩm, kho, đơn, voucher, thanh toán) |
| **Staff** | `staff@technova.vn` | `Staff@123` | Quản lý sản phẩm, nhập kho, cập nhật trạng thái đơn hàng |
| **Customer** | `customer@technova.vn` | `Customer@123` | Mua hàng, giỏ hàng, thanh toán Sandbox, xem lịch sử đơn, đánh giá sản phẩm |

**Mã giảm giá mẫu:** `WELCOME10` (giảm 10% tối đa 500k), `TECH500K` (giảm 500k đơn từ 10tr), `FREESHIP` (giảm 30k).

---

## 4. Kịch Bản Demo Bảo Vệ Đồ Án (10 Phút)

1. **Chứng minh kiến trúc SOA:** Mở `http://localhost:8000/health/services`, `http://localhost:8000/docs` và **phpMyAdmin** để cho giảng viên thấy 6 dịch vụ chạy độc lập với 6 database tách biệt.
2. **Luồng Happy Path (Đặt hàng + Voucher + Thanh toán Sandbox):**
   - Đăng nhập `customer@technova.vn` → chọn **iPhone 16 Pro Max** (tồn `25`) → thêm vào giỏ → nhập mã `WELCOME10` → chọn **SandboxPay** → bấm **Đặt hàng**.
   - Bấm **Xác nhận thanh toán thành công (PAID)** → đơn chuyển `CONFIRMED`, tồn kho trừ còn `24`, nhận thông báo xác nhận.
3. **Luồng Bù Trừ (Compensation — Hết hàng / Thanh toán thất bại):**
   - Chọn **ASUS ROG Zephyrus G14 OLED** (tồn chỉ còn `2`). Đặt số lượng `5` → bị chặn `409 INSUFFICIENT_STOCK`.
   - Đặt lại số lượng `1` → ở trang SandboxPay bấm **Giả lập thanh toán thất bại** → đơn tự hủy `CANCELLED` và tồn kho tự hoàn lại đúng `2`!
4. **Phân quyền & Thống kê Doanh thu:** Đăng nhập `admin@technova.vn` → `/admin`: xem **Biểu đồ doanh thu**, **Xuất báo cáo CSV**, **Cảnh báo tồn kho thấp**, **Nhập kho**, và **Thêm sản phẩm mới** (tự đồng bộ SKU sang Inventory Service).
5. **Kiểm thử tự động Postman:** Import [TechNova-SOA.postman_collection.json](postman/TechNova-SOA.postman_collection.json) và bấm **Run Collection**.

---

## 5. Tài Liệu Đồ Án Kèm Theo

- [Sơ đồ kiến trúc SOA](docs/architecture.md)
- [Sơ đồ nghiệp vụ (Sequence Diagrams)](docs/sequence-diagrams.md)
- [Đặc tả API & Bảng mã lỗi](docs/api-specification.md)
- [File OpenAPI 3.0](docs/openapi.yaml)
- [Script khởi tạo 6 DB MySQL](infra/mysql/init-dbs.sql)
- [Bộ kiểm thử Postman E2E](postman/TechNova-SOA.postman_collection.json)
