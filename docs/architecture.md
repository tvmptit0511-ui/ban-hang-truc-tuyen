# Sơ Đồ Kiến Trúc Hướng Dịch Vụ (SOA) — TechNova Store

## 1. Kiến Trúc Tổng Thể

Hệ thống áp dụng kiến trúc **SOA (Service-Oriented Architecture)** với 1 **API Gateway** ở lớp biên và **6 dịch vụ nghiệp vụ độc lập**, mỗi dịch vụ sở hữu hoàn toàn cơ sở dữ liệu riêng (**Database-per-Service**) và giao tiếp với nhau qua **REST API/JSON** kèm hợp đồng dữ liệu tường minh.

```mermaid
flowchart TD
    FE["Web Frontend (React + Vite) :3000 / :5173"]
    GW["API Gateway (Express Proxy, JWT, Rate Limit, Swagger) :8000"]

    Auth["1. Auth & User Service :4001"]
    Prod["2. Product & Catalog Service :4002"]
    Inv["3. Inventory Service :4003"]
    Ord["4. Order & Cart Service (Orchestrator) :4004"]
    Pay["5. Payment Service :4005"]
    Promo["6. Promo, Analytics & Notify Service :4006"]

    DB1[("auth_db")]
    DB2[("product_db")]
    DB3[("inventory_db")]
    DB4[("order_db")]
    DB5[("payment_db")]
    DB6[("promo_notify_db")]

    FE -->|"REST / HTTPS"| GW
    GW --> Auth
    GW --> Prod
    GW --> Inv
    GW --> Ord
    GW --> Pay
    GW --> Promo

    Ord -->|"validate-items"| Prod
    Ord -->|"reserve / commit / release"| Inv
    Ord -->|"reserve / commit / release voucher & notify"| Promo
    Ord -->|"create / refund"| Pay
    Pay -->|"payment-callback (IPN)"| Ord
    Prod -->|"init-sku"| Inv
    Prod -->|"verify-purchase (review)"| Ord
    Inv -->|"low-stock alert"| Promo
    Promo -->|"orders/stats & low-stock"| Ord
    Promo -->|"low-stock"| Inv

    Auth --- DB1
    Prod --- DB2
    Inv --- DB3
    Ord --- DB4
    Pay --- DB5
    Promo --- DB6
```

## 2. Ranh Giới Dịch Vụ & Bảng Port

| Thành phần | Port | Database riêng | Trách nhiệm chính |
| :--- | :---: | :--- | :--- |
| **API Gateway** | `8000` | Không có | Định tuyến, xác thực JWT, kiểm soát RBAC `/api/admin/*`, chặn `/internal/*`, Rate Limit, gắn `X-Correlation-ID`, phục vụ Swagger `/docs` và `/health/services`. |
| **Auth & User Service** | `4001` | `auth_db` | Đăng ký, đăng nhập, JWT Access + Refresh Token, phân quyền `CUSTOMER/STAFF/ADMIN`, sổ địa chỉ giao hàng. |
| **Product & Catalog Service** | `4002` | `product_db` | Danh mục, sản phẩm, biến thể SKU, tìm kiếm/lọc/phân trang, đánh giá có xác minh đã mua. |
| **Inventory Service** | `4003` | `inventory_db` | Tồn kho thời gian thực, giữ chỗ có TTL 15 phút (`SELECT ... FOR UPDATE`), xuất kho, hoàn kho, cảnh báo tồn thấp, sổ cái biến động kho. |
| **Order & Cart Service** | `4004` | `order_db` | Giỏ hàng, điều phối quy trình đặt hàng (Saga Orchestrator + Compensation), quản lý trạng thái đơn & lịch sử mua, `Idempotency-Key`. |
| **Payment Service** | `4005` | `payment_db` | Ghi nhận thanh toán COD/Online, tích hợp cổng thanh toán Sandbox (Mock Simulator & VNPay Sandbox), xác thực chữ ký HMAC-SHA256 Webhook/IPN, hoàn tiền. |
| **Promo, Analytics & Notify** | `4006` | `promo_notify_db` | Quản lý & khóa lượt mã giảm giá (Voucher), tổng hợp thống kê doanh thu & xuất CSV, thông báo in-app & gửi email SMTP. |

## 3. Các Nguyên Tắc SOA Đã Thực Thi
1. **Service Boundary (Ranh giới dịch vụ):** Mỗi dịch vụ chạy tiến trình độc lập, có `package.json` và database riêng biệt, không truy vấn SQL trực tiếp sang bảng của dịch vụ khác.
2. **Explicit Contract (Hợp đồng tường minh):** Tất cả endpoint công khai và nội bộ (`/internal/*`) đều tuân thủ envelope JSON chuẩn (`success`, `data`, `error`, `meta.traceId`) và mô tả trong `docs/openapi.yaml`.
3. **Internal Service Security:** API Gateway chặn mọi truy cập từ bên ngoài vào `/internal/*`; giao tiếp nội bộ giữa các dịch vụ bắt buộc có header `X-Internal-Service-Key`.
4. **Resilience & Consistency:** Chống bán vượt tồn bằng row-level lock (`FOR UPDATE`), chống đặt trùng bằng `Idempotency-Key`, và bù trừ tự động (Compensation) hoàn kho + hoàn voucher khi thanh toán thất bại hoặc hủy đơn.
