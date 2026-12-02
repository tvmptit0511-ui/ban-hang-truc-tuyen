import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Trash2,
  Tag,
  CreditCard,
  Truck,
  MapPin,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  ShoppingBag,
} from 'lucide-react';
import { apiRequest, formatVnd } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface CartItem {
  productId: string;
  skuId: string;
  skuCode: string;
  productName: string;
  variantName: string;
  thumbnailUrl: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  availableStock: number;
}

interface Address {
  id: string;
  recipientName: string;
  phone: string;
  province: string;
  district: string;
  ward: string;
  streetAddress: string;
  isDefault: boolean;
}

interface Voucher {
  code: string;
  title: string;
  minOrderValue: number;
}

export const CartCheckoutPage: React.FC = () => {
  const { user, refreshCartCount, refreshNotifications } = useAuth();
  const navigate = useNavigate();

  const [items, setItems] = useState<CartItem[]>([]);
  const [subtotal, setSubtotal] = useState(0);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [customAddr, setCustomAddr] = useState({
    recipientName: user?.fullName || '',
    phone: user?.phone || '',
    province: 'Hà Nội',
    district: 'Hà Đông',
    ward: 'Mộ Lao',
    streetAddress: '',
  });
  const [voucherCode, setVoucherCode] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<{ code: string; discountAmount: number; title: string } | null>(
    null
  );
  const [voucherError, setVoucherError] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'SANDBOX_MOCK' | 'COD'>('SANDBOX_MOCK');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [placing, setPlacing] = useState(false);
  const [orderError, setOrderError] = useState('');

  const loadData = async () => {
    setLoading(true);
    try {
      const [cartRes, addrRes, voucherRes] = await Promise.all([
        apiRequest<{ items: CartItem[]; subtotal: number }>('/api/cart'),
        apiRequest<Address[]>('/api/users/me/addresses').catch(() => ({ data: [] as Address[] })),
        apiRequest<Voucher[]>('/api/vouchers/public').catch(() => ({ data: [] as Voucher[] })),
      ]);
      setItems(cartRes.data.items);
      setSubtotal(cartRes.data.subtotal);
      setAddresses(addrRes.data);
      setVouchers(voucherRes.data);
      if (addrRes.data.length > 0 && !selectedAddressId) {
        const def = addrRes.data.find((a) => a.isDefault) || addrRes.data[0];
        setSelectedAddressId(def.id);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateQty = async (skuId: string, nextQty: number) => {
    await apiRequest(`/api/cart/items/${skuId}`, { method: 'PUT', body: { quantity: nextQty } });
    setAppliedVoucher(null);
    await Promise.all([loadData(), refreshCartCount()]);
  };

  const applyVoucher = async (codeToCheck?: string) => {
    const code = (codeToCheck ?? voucherCode).trim().toUpperCase();
    if (!code) return;
    setVoucherCode(code);
    setVoucherError('');
    try {
      const res = await apiRequest<{ code: string; title: string; discountAmount: number }>('/api/vouchers/check', {
        method: 'POST',
        body: { code, subtotal },
      });
      setAppliedVoucher(res.data);
    } catch (err) {
      setAppliedVoucher(null);
      setVoucherError((err as Error).message);
    }
  };

  const shippingFee = subtotal >= 2000000 || subtotal === 0 ? 0 : 30000;
  const discountAmount = appliedVoucher?.discountAmount || 0;
  const grandTotal = Math.max(0, subtotal + shippingFee - discountAmount);

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderError('');

    const chosenAddress = addresses.find((a) => a.id === selectedAddressId) || customAddr;
    if (!chosenAddress.recipientName || !chosenAddress.phone || !chosenAddress.streetAddress) {
      setOrderError('Vui lòng chọn địa chỉ giao hàng hoặc điền đầy đủ thông tin người nhận.');
      return;
    }

    setPlacing(true);
    try {
      const idempotencyKey = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await apiRequest<{
        order: { id: string; orderCode: string };
        payment: { paymentId: string; paymentUrl: string | null };
      }>('/api/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: {
          shippingAddress: {
            recipientName: chosenAddress.recipientName,
            phone: chosenAddress.phone,
            province: chosenAddress.province,
            district: chosenAddress.district,
            ward: chosenAddress.ward,
            streetAddress: chosenAddress.streetAddress,
          },
          paymentMethod,
          voucherCode: appliedVoucher?.code || undefined,
          note,
        },
      });

      await Promise.all([refreshCartCount(), refreshNotifications()]);

      if (paymentMethod === 'SANDBOX_MOCK' && res.data.payment.paymentId) {
        navigate(`/sandbox-pay/${res.data.payment.paymentId}`);
      } else {
        navigate(`/orders/${res.data.order.id}`);
      }
    } catch (err) {
      setOrderError((err as Error).message);
    } finally {
      setPlacing(false);
    }
  };

  if (loading) {
    return <div className="mx-auto max-w-7xl px-4 py-16 text-center text-slate-500">Đang tải giỏ hàng...</div>;
  }

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-20 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
          <ShoppingBag className="h-8 w-8" />
        </div>
        <h1 className="mt-4 text-2xl font-bold text-slate-900">Giỏ hàng của bạn đang trống</h1>
        <p className="mt-2 text-sm text-slate-500">Khám phá các sản phẩm công nghệ mới nhất tại TechNova Store.</p>
        <Link
          to="/"
          className="mt-6 inline-flex rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          Tiếp tục mua sắm
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-extrabold text-slate-900">Giỏ hàng & Thanh toán</h1>
      <p className="mt-1 text-sm text-slate-500">
        Luồng SOA: Order Service xác thực giá (Product) → áp dụng voucher (Promo) → giữ chỗ tồn kho (Inventory) → tạo phiên thanh toán (Payment)
      </p>

      <form onSubmit={handlePlaceOrder} className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Cart Items */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-bold text-slate-900">Sản phẩm trong giỏ ({items.length})</h2>
            <div className="mt-4 divide-y divide-slate-100">
              {items.map((item) => (
                <div key={item.skuId} className="flex flex-col gap-4 py-4 sm:flex-row sm:items-center">
                  <img
                    src={item.thumbnailUrl}
                    alt={item.productName}
                    className="h-20 w-20 rounded-xl object-cover ring-1 ring-slate-200"
                  />
                  <div className="flex-1">
                    <div className="text-sm font-bold text-slate-900">{item.productName}</div>
                    <div className="text-xs text-slate-500">
                      {item.variantName} • SKU: <span className="font-mono">{item.skuCode}</span>
                    </div>
                    <div className="mt-1 text-xs">
                      <span className={item.quantity > item.availableStock ? 'font-bold text-rose-600' : 'text-emerald-600'}>
                        Tồn kho khả dụng: {item.availableStock}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center rounded-lg border border-slate-200">
                      <button
                        type="button"
                        onClick={() => updateQty(item.skuId, item.quantity - 1)}
                        className="px-2.5 py-1 text-sm font-bold text-slate-600 hover:bg-slate-100"
                      >
                        -
                      </button>
                      <span className="w-8 text-center text-sm font-semibold">{item.quantity}</span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.skuId, item.quantity + 1)}
                        className="px-2.5 py-1 text-sm font-bold text-slate-600 hover:bg-slate-100"
                      >
                        +
                      </button>
                    </div>
                    <div className="w-28 text-right text-sm font-bold text-slate-900">{formatVnd(item.lineTotal)}</div>
                    <button
                      type="button"
                      onClick={() => updateQty(item.skuId, 0)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Shipping Address */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <MapPin className="h-4 w-4 text-indigo-600" />
              Địa chỉ giao hàng
            </h2>

            {addresses.length > 0 && (
              <div className="mt-4 space-y-2.5">
                {addresses.map((addr) => (
                  <label
                    key={addr.id}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                      selectedAddressId === addr.id
                        ? 'border-indigo-600 bg-indigo-50/50'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="address"
                      checked={selectedAddressId === addr.id}
                      onChange={() => setSelectedAddressId(addr.id)}
                      className="mt-1"
                    />
                    <div className="text-sm">
                      <div className="font-semibold text-slate-900">
                        {addr.recipientName} — {addr.phone}
                      </div>
                      <div className="text-slate-600">
                        {addr.streetAddress}, {addr.ward}, {addr.district}, {addr.province}
                      </div>
                    </div>
                  </label>
                ))}
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-indigo-600">
                  <input
                    type="radio"
                    name="address"
                    checked={selectedAddressId === 'custom'}
                    onChange={() => setSelectedAddressId('custom')}
                  />
                  Nhập địa chỉ giao hàng khác
                </label>
              </div>
            )}

            {(addresses.length === 0 || selectedAddressId === 'custom') && (
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  placeholder="Tên người nhận"
                  value={customAddr.recipientName}
                  onChange={(e) => setCustomAddr({ ...customAddr, recipientName: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Số điện thoại"
                  value={customAddr.phone}
                  onChange={(e) => setCustomAddr({ ...customAddr, phone: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Tỉnh / Thành phố"
                  value={customAddr.province}
                  onChange={(e) => setCustomAddr({ ...customAddr, province: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Quận / Huyện"
                  value={customAddr.district}
                  onChange={(e) => setCustomAddr({ ...customAddr, district: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Phường / Xã"
                  value={customAddr.ward}
                  onChange={(e) => setCustomAddr({ ...customAddr, ward: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Số nhà, tên đường"
                  value={customAddr.streetAddress}
                  onChange={(e) => setCustomAddr({ ...customAddr, streetAddress: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
            )}
          </div>

          {/* Payment Method */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <CreditCard className="h-4 w-4 text-indigo-600" />
              Phương thức thanh toán
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
                  paymentMethod === 'SANDBOX_MOCK'
                    ? 'border-indigo-600 bg-indigo-50/60 ring-2 ring-indigo-100'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="payMethod"
                  checked={paymentMethod === 'SANDBOX_MOCK'}
                  onChange={() => setPaymentMethod('SANDBOX_MOCK')}
                  className="mt-1"
                />
                <div>
                  <div className="text-sm font-bold text-slate-900">Thanh toán Online (SandboxPay)</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    Mở cổng thanh toán Sandbox có ký Webhook HMAC (test được cả Thành công & Thất bại hoàn kho)
                  </div>
                </div>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
                  paymentMethod === 'COD'
                    ? 'border-indigo-600 bg-indigo-50/60 ring-2 ring-indigo-100'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="payMethod"
                  checked={paymentMethod === 'COD'}
                  onChange={() => setPaymentMethod('COD')}
                  className="mt-1"
                />
                <div>
                  <div className="text-sm font-bold text-slate-900">Thanh toán khi nhận hàng (COD)</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    Xác nhận đơn & trừ kho ngay lập tức, thanh toán tiền mặt khi shipper giao hàng
                  </div>
                </div>
              </label>
            </div>

            <div className="mt-4">
              <label className="text-xs font-semibold text-slate-600">Ghi chú đơn hàng (tuỳ chọn)</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ví dụ: Giao giờ hành chính, gọi trước 15 phút..."
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500"
              />
            </div>
          </div>
        </div>

        {/* Summary & Voucher */}
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Tag className="h-4 w-4 text-indigo-600" />
              Mã giảm giá (Promotion Service)
            </h2>
            <div className="mt-3 flex gap-2">
              <input
                type="text"
                value={voucherCode}
                onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                placeholder="Nhập mã (VD: WELCOME10)"
                className="flex-1 rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm uppercase outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => applyVoucher()}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-600"
              >
                Áp dụng
              </button>
            </div>

            {vouchers.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {vouchers.map((v) => (
                  <button
                    key={v.code}
                    type="button"
                    onClick={() => applyVoucher(v.code)}
                    className="rounded-lg border border-dashed border-indigo-300 bg-indigo-50 px-2.5 py-1 font-mono text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                    title={v.title}
                  >
                    {v.code}
                  </button>
                ))}
              </div>
            )}

            {appliedVoucher && (
              <div className="mt-3 flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                Đã áp dụng <strong>{appliedVoucher.code}</strong>: giảm {formatVnd(appliedVoucher.discountAmount)}
              </div>
            )}
            {voucherError && (
              <div className="mt-3 flex items-center gap-1.5 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {voucherError}
              </div>
            )}

            <div className="mt-6 space-y-2.5 border-t border-slate-100 pt-4 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Tạm tính</span>
                <span className="font-semibold text-slate-900">{formatVnd(subtotal)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span className="flex items-center gap-1">
                  <Truck className="h-3.5 w-3.5" /> Phí vận chuyển
                </span>
                <span className="font-semibold text-emerald-600">
                  {shippingFee === 0 ? 'Miễn phí' : formatVnd(shippingFee)}
                </span>
              </div>
              {discountAmount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Giảm giá ({appliedVoucher?.code})</span>
                  <span className="font-bold">-{formatVnd(discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-100 pt-3 text-base font-extrabold text-slate-900">
                <span>Tổng thanh toán</span>
                <span className="text-indigo-600">{formatVnd(grandTotal)}</span>
              </div>
            </div>

            {orderError && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{orderError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={placing}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4" />
              {placing ? 'Đang xử lý đơn hàng qua SOA...' : 'Đặt hàng ngay'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
