# Sơ Đồ Nghiệp Vụ (Sequence Diagrams)

## 1. Luồng Tích Hợp Chính: Đặt Hàng & Thanh Toán Trực Tuyến Thành Công

```mermaid
sequenceDiagram
    actor KH as Khách hàng (Frontend)
    participant GW as API Gateway (:8000)
    participant ORD as Order Service (:4004)
    participant PROD as Product Service (:4002)
    participant PROMO as Promo & Notify (:4006)
    participant INV as Inventory Service (:4003)
    participant PAY as Payment Service (:4005)

    KH->>GW: POST /api/orders (JWT, Idempotency-Key, voucherCode, SANDBOX_MOCK)
    GW->>GW: Verify JWT, attach X-User-Id & X-Correlation-ID
    GW->>ORD: Forward POST /api/orders

    ORD->>PROD: POST /internal/products/validate-items
    PROD-->>ORD: 200 OK (giá chuẩn & tên biến thể từ DB)

    opt Có mã giảm giá
        ORD->>PROMO: POST /internal/vouchers/reserve
        PROMO-->>ORD: 201 Created (reservationId, discountAmount)
    end

    ORD->>INV: POST /internal/inventory/reserve (SELECT ... FOR UPDATE, TTL 15m)
    INV-->>ORD: 201 Created (inventoryReservationId)

    ORD->>ORD: Lưu đơn hàng trạng thái PENDING_PAYMENT
    ORD->>PAY: POST /internal/payments/create
    PAY-->>ORD: 201 Created (paymentId, paymentUrl)
    ORD-->>KH: 201 Created (order, paymentUrl)

    KH->>PAY: Xác nhận thanh toán trên trang SandboxPay
    PAY->>PAY: Ký HMAC-SHA256, ghi payment_logs, đổi trạng thái PAID
    PAY->>ORD: POST /internal/orders/{id}/payment-callback (PAID)
    ORD->>ORD: Đổi trạng thái đơn sang CONFIRMED
    ORD->>INV: POST /internal/inventory/commit (trừ kho chính thức)
    ORD->>PROMO: POST /internal/vouchers/commit & gửi thông báo xác nhận
    ORD-->>PAY: 200 OK
```

## 2. Luồng Bù Trừ (Compensation): Thanh Toán Thất Bại Hoặc Hủy Đơn

```mermaid
sequenceDiagram
    actor KH as Khách hàng
    participant PAY as Payment Service (:4005)
    participant ORD as Order Service (:4004)
    participant INV as Inventory Service (:4003)
    participant PROMO as Promo & Notify (:4006)

    KH->>PAY: Chọn "Giả lập thanh toán thất bại" tại SandboxPay
    PAY->>PAY: Cập nhật giao dịch FAILED & ghi log
    PAY->>ORD: POST /internal/orders/{id}/payment-callback (FAILED)
    ORD->>ORD: Cập nhật đơn sang CANCELLED + ghi Order Timeline
    ORD->>INV: POST /internal/inventory/release (nhả reserved_qty về available_qty)
    INV-->>ORD: 200 OK (status: RELEASED)
    opt Đơn có dùng mã giảm giá
        ORD->>PROMO: POST /internal/vouchers/release (hoàn lại used_count)
    end
    ORD->>PROMO: POST /internal/notifications/send (thông báo hủy đơn & hoàn kho)
    ORD-->>PAY: 200 OK
```
