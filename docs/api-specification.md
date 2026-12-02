# Đặc Tả API & Bảng Mã Lỗi — TechNova SOA

## 1. Cấu Trúc Response Thống Nhất

Mọi dịch vụ trong hệ thống trả về cùng định dạng JSON:

```json
{
  "success": true,
  "data": { },
  "error": null,
  "meta": {
    "traceId": "d8f6e8e0-7d7c-4f22-8f7a-0df6f1a71a21",
    "timestamp": "2026-12-02T12:30:00.000Z",
    "service": "order-service"
  }
}
```

## 2. Danh Sách Endpoint Chính (Qua API Gateway `http://localhost:8000`)

| Dịch vụ | Method | Endpoint | Phân quyền | Mô tả |
| :--- | :---: | :--- | :---: | :--- |
| Gateway | `GET` | `/health/services` | Public | Kiểm tra sức khỏe toàn bộ 6 dịch vụ SOA |
| Auth | `POST` | `/api/auth/register` | Public | Đăng ký khách hàng mới |
| Auth | `POST` | `/api/auth/login` | Public | Đăng nhập, trả JWT Access & Refresh Token |
| Auth | `POST` | `/api/auth/refresh` | Public | Cấp lại Access Token (xoay vòng Refresh Token) |
| Auth | `GET/PUT` | `/api/users/me` | Auth | Xem/cập nhật hồ sơ cá nhân |
| Auth | `GET/POST/DELETE` | `/api/users/me/addresses` | Auth | Quản lý sổ địa chỉ giao hàng |
| Product | `GET` | `/api/categories` | Public | Danh sách danh mục |
| Product | `GET` | `/api/products` | Public | Tìm kiếm, lọc, sắp xếp & phân trang sản phẩm |
| Product | `GET` | `/api/products/:slug` | Public | Chi tiết sản phẩm, biến thể SKU & đánh giá |
| Product | `POST` | `/api/products/:id/reviews` | Auth | Đánh giá sản phẩm (xác minh lịch sử mua từ Order Service) |
| Product | `POST/PUT/DELETE` | `/api/admin/products` | Admin/Staff | Quản trị sản phẩm (tự khởi tạo tồn kho trên Inventory) |
| Inventory | `GET` | `/api/inventory/:skuId` | Public | Tra cứu tồn kho thực tế của 1 SKU |
| Inventory | `POST` | `/api/inventory/batch` | Public | Tra cứu tồn kho hàng loạt cho danh sách sản phẩm |
| Inventory | `GET` | `/api/admin/inventory` | Admin/Staff | Xem toàn bộ tồn kho & tồn giữ chỗ |
| Inventory | `POST` | `/api/admin/inventory/import` | Admin/Staff | Nhập bổ sung tồn kho & ghi lịch sử kho |
| Order | `GET/POST/PUT/DELETE` | `/api/cart`, `/api/cart/items` | Auth | Quản lý giỏ hàng (đồng bộ giá & tồn) |
| Order | `POST` | `/api/orders` | Auth | **Quy trình cốt lõi:** Đặt hàng tích hợp 5 dịch vụ + `Idempotency-Key` |
| Order | `GET` | `/api/orders`, `/api/orders/:id` | Auth | Lịch sử mua hàng & dòng thời gian đơn hàng |
| Order | `POST` | `/api/orders/:id/cancel` | Auth | Hủy đơn & bù trừ hoàn kho/hoàn voucher/hoàn tiền |
| Order | `GET/PATCH` | `/api/admin/orders/:id/status` | Admin/Staff | Quản lý và chuyển trạng thái đơn hàng |
| Payment | `GET` | `/api/payments/sandbox/:id` | Public | Lấy thông tin phiên thanh toán Sandbox |
| Payment | `POST` | `/api/payments/sandbox/:id/complete` | Public | Giả lập thanh toán thành công/thất bại tại Sandbox |
| Payment | `POST` | `/api/payments/webhook` | HMAC Signed | Nhận Webhook IPN từ cổng thanh toán ngoài |
| Payment | `GET` | `/api/admin/payments` | Admin/Staff | Danh sách giao dịch thanh toán |
| Promo | `GET` | `/api/vouchers/public` | Public | Danh sách mã giảm giá khả dụng |
| Promo | `POST` | `/api/vouchers/check` | Auth | Kiểm tra hợp lệ & tính số tiền giảm |
| Promo | `GET/POST` | `/api/admin/vouchers` | Admin/Staff | Quản lý mã giảm giá |
| Promo | `GET` | `/api/notifications` | Auth | Thông báo xác nhận đơn / cảnh báo tồn thấp |
| Promo | `GET` | `/api/admin/analytics/revenue` | Admin/Staff | Thống kê doanh thu, top sản phẩm & cảnh báo tồn |
| Promo | `GET` | `/api/admin/analytics/export` | Admin/Staff | Xuất báo cáo doanh thu định dạng CSV |

## 3. Bảng Mã Lỗi Nghiệp Vụ Chuẩn

| HTTP | Mã lỗi (`error.code`) | Ý nghĩa |
| :---: | :--- | :--- |
| `400` | `VALIDATION_ERROR` | Dữ liệu đầu vào thiếu hoặc sai định dạng |
| `400` | `EMPTY_CART` | Giỏ hàng trống khi tiến hành đặt hàng |
| `400` | `VOUCHER_EXPIRED` / `VOUCHER_MIN_ORDER_NOT_MET` | Mã giảm giá hết hạn hoặc chưa đủ giá trị đơn tối thiểu |
| `401` | `UNAUTHORIZED` / `TOKEN_INVALID` | Chưa đăng nhập hoặc JWT hết hạn/không hợp lệ |
| `401` | `PAYMENT_SIGNATURE_INVALID` | Chữ ký HMAC-SHA256 của Webhook thanh toán không khớp |
| `403` | `FORBIDDEN_ADMIN_ONLY` | Tài khoản `CUSTOMER` cố truy cập API quản trị |
| `403` | `FORBIDDEN_INTERNAL_ROUTE` | Gọi trực tiếp `/internal/*` từ bên ngoài API Gateway |
| `403` | `PURCHASE_REQUIRED` | Chưa mua sản phẩm nên không được gửi đánh giá |
| `409` | `INSUFFICIENT_STOCK` | Số lượng đặt vượt quá tồn kho khả dụng tại Inventory Service |
| `409` | `ORDER_CANNOT_CANCEL` | Đơn đã chuyển sang giai đoạn giao hàng, không thể hủy |
| `429` | `RATE_LIMIT_EXCEEDED` | Vượt quá giới hạn tốc độ gọi API trên Gateway |
| `503` | `SERVICE_UNAVAILABLE` | Một dịch vụ thành phần đang tạm ngừng hoạt động |
