import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Package, ArrowLeft, Clock, CreditCard, MapPin, XCircle } from 'lucide-react';
import { apiRequest, formatDateTime, formatVnd, ORDER_STATUS_META, PAYMENT_STATUS_META } from '../lib/api';

interface OrderItem {
  skuCode: string;
  productName: string;
  variantName: string;
  thumbnailUrl?: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

interface OrderRecord {
  id: string;
  orderCode: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  paymentId: string | null;
  subtotal: number;
  shippingFee: number;
  discountAmount: number;
  totalAmount: number;
  voucherCode: string | null;
  shippingAddress: {
    recipientName: string;
    phone: string;
    province: string;
    district: string;
    ward: string;
    streetAddress: string;
  };
  cancelReason: string | null;
  createdAt: string;
  items: OrderItem[];
  history?: Array<{ id: string; status: string; note: string; actor: string; createdAt: string }>;
}

export const OrdersPage: React.FC = () => {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<OrderRecord[]>('/api/orders')
      .then((res) => setOrders(res.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="mx-auto max-w-5xl px-4 py-16 text-center text-slate-500">Đang tải lịch sử mua hàng...</div>;
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-extrabold text-slate-900">Lịch sử mua hàng</h1>
      <p className="mt-1 text-sm text-slate-500">Theo dõi trạng thái xử lý đơn hàng và kết quả thanh toán</p>

      {orders.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-slate-500">
          Bạn chưa có đơn hàng nào.
        </div>
      ) : (
        <div className="mt-6 space-y-4">
          {orders.map((ord) => {
            const st = ORDER_STATUS_META[ord.status] || { label: ord.status, badge: 'bg-slate-100 text-slate-700' };
            const pst = PAYMENT_STATUS_META[ord.paymentStatus] || { label: ord.paymentStatus, badge: 'bg-slate-100' };
            return (
              <Link
                key={ord.id}
                to={`/orders/${ord.id}`}
                className="block rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-300 hover:shadow-md"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-3">
                    <Package className="h-5 w-5 text-indigo-600" />
                    <span className="font-mono text-sm font-bold text-slate-900">{ord.orderCode}</span>
                    <span className="text-xs text-slate-400">{formatDateTime(ord.createdAt)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${pst.badge}`}>{pst.label}</span>
                    <span className={`rounded-full border px-3 py-0.5 text-xs font-bold ${st.badge}`}>{st.label}</span>
                  </div>
                </div>

                <div className="mt-3 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="space-y-1 text-sm text-slate-700">
                    {ord.items.map((item, idx) => (
                      <div key={idx}>
                        <strong>{item.quantity}×</strong> {item.productName}{' '}
                        <span className="text-xs text-slate-400">({item.variantName})</span>
                      </div>
                    ))}
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-slate-400">Tổng thanh toán</div>
                    <div className="text-lg font-extrabold text-indigo-600">{formatVnd(ord.totalAmount)}</div>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const OrderDetailPage: React.FC = () => {
  const { id } = useParams();
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [msg, setMsg] = useState('');

  const loadOrder = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await apiRequest<OrderRecord>(`/api/orders/${id}`);
      setOrder(res.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleCancel = async () => {
    if (!order || !window.confirm('Xác nhận hủy đơn hàng này? Tồn kho và thanh toán (nếu có) sẽ được tự động hoàn lại.')) return;
    setCancelling(true);
    setMsg('');
    try {
      await apiRequest(`/api/orders/${order.id}/cancel`, {
        method: 'POST',
        body: { reason: 'Khách hàng chủ động hủy đơn' },
      });
      setMsg('Đã hủy đơn hàng và kích hoạt hoàn kho thành công.');
      await loadOrder();
    } catch (err) {
      setMsg((err as Error).message);
    } finally {
      setCancelling(false);
    }
  };

  if (loading) return <div className="mx-auto max-w-4xl px-4 py-16 text-center text-slate-500">Đang tải chi tiết đơn...</div>;
  if (!order) return <div className="mx-auto max-w-4xl px-4 py-16 text-center text-rose-600">Không tìm thấy đơn hàng.</div>;

  const st = ORDER_STATUS_META[order.status] || { label: order.status, badge: 'bg-slate-100' };
  const pst = PAYMENT_STATUS_META[order.paymentStatus] || { label: order.paymentStatus, badge: 'bg-slate-100' };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <Link to="/orders" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-indigo-600">
        <ArrowLeft className="h-4 w-4" /> Quay lại danh sách đơn hàng
      </Link>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-mono text-2xl font-extrabold text-slate-900">Đơn hàng {order.orderCode}</h1>
          <p className="text-xs text-slate-500">Tạo lúc {formatDateTime(order.createdAt)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${pst.badge}`}>{pst.label}</span>
          <span className={`rounded-full border px-3.5 py-1 text-xs font-bold ${st.badge}`}>{st.label}</span>
          {order.status === 'PENDING_PAYMENT' && order.paymentId && (
            <Link
              to={`/sandbox-pay/${order.paymentId}`}
              className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
            >
              Thanh toán ngay
            </Link>
          )}
          {['PENDING_PAYMENT', 'CONFIRMED'].includes(order.status) && (
            <button
              type="button"
              disabled={cancelling}
              onClick={handleCancel}
              className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
            >
              <XCircle className="h-3.5 w-3.5" />
              {cancelling ? 'Đang hủy...' : 'Hủy đơn & Hoàn kho'}
            </button>
          )}
        </div>
      </div>

      {msg && <div className="mt-4 rounded-xl bg-indigo-50 p-3 text-sm text-indigo-800">{msg}</div>}

      <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <MapPin className="h-4 w-4 text-indigo-600" /> Thông tin giao hàng
          </h2>
          <div className="mt-3 text-sm text-slate-600">
            <div className="font-bold text-slate-900">
              {order.shippingAddress.recipientName} • {order.shippingAddress.phone}
            </div>
            <div className="mt-1">
              {order.shippingAddress.streetAddress}, {order.shippingAddress.ward}, {order.shippingAddress.district},{' '}
              {order.shippingAddress.province}
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <CreditCard className="h-4 w-4 text-indigo-600" /> Chi tiết thanh toán
          </h2>
          <div className="mt-3 space-y-1.5 text-sm">
            <div className="flex justify-between text-slate-600">
              <span>Phương thức</span>
              <span className="font-semibold text-slate-900">{order.paymentMethod}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Tạm tính</span>
              <span>{formatVnd(order.subtotal)}</span>
            </div>
            {order.discountAmount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Mã giảm giá ({order.voucherCode})</span>
                <span>-{formatVnd(order.discountAmount)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-slate-100 pt-2 font-extrabold text-indigo-600">
              <span>Tổng cộng</span>
              <span>{formatVnd(order.totalAmount)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Items */}
      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-bold text-slate-900">Sản phẩm đã đặt</h2>
        <div className="mt-3 divide-y divide-slate-100">
          {order.items.map((item, idx) => (
            <div key={idx} className="flex items-center justify-between py-3 text-sm">
              <div>
                <div className="font-semibold text-slate-900">{item.productName}</div>
                <div className="text-xs text-slate-500">
                  {item.variantName} • SL: {item.quantity} × {formatVnd(item.unitPrice)}
                </div>
              </div>
              <div className="font-bold text-slate-900">{formatVnd(item.lineTotal)}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Timeline */}
      {order.history && order.history.length > 0 && (
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Clock className="h-4 w-4 text-indigo-600" /> Dòng thời gian xử lý đơn hàng
          </h2>
          <ol className="mt-4 space-y-3 border-l-2 border-indigo-200 pl-4">
            {order.history.map((h) => (
              <li key={h.id} className="relative text-sm">
                <span className="absolute -left-[22px] top-1.5 h-2.5 w-2.5 rounded-full bg-indigo-600" />
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-slate-900">{ORDER_STATUS_META[h.status]?.label || h.status}</span>
                  <span className="text-xs text-slate-400">• {formatDateTime(h.createdAt)}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">{h.actor}</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600">{h.note}</p>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
};
