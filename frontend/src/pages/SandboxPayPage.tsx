import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ShieldCheck, CheckCircle2, XCircle, CreditCard, Lock } from 'lucide-react';
import { apiRequest, formatVnd } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface SandboxPayment {
  id: string;
  orderId: string;
  orderCode: string;
  amount: number;
  method: string;
  provider: string;
  transactionRef: string;
  status: string;
}

export const SandboxPayPage: React.FC = () => {
  const { paymentId } = useParams();
  const navigate = useNavigate();
  const { refreshNotifications } = useAuth();

  const [payment, setPayment] = useState<SandboxPayment | null>(null);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!paymentId) return;
    apiRequest<SandboxPayment>(`/api/payments/sandbox/${paymentId}`)
      .then((res) => setPayment(res.data))
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, [paymentId]);

  const handleOutcome = async (outcome: 'PAID' | 'FAILED') => {
    if (!payment) return;
    setProcessing(true);
    setError('');
    try {
      await apiRequest(`/api/payments/sandbox/${payment.id}/complete`, {
        method: 'POST',
        body: {
          outcome,
          reason: outcome === 'FAILED' ? 'Giả lập số dư thẻ không đủ / khách hủy tại cổng Sandbox' : undefined,
        },
      });
      await refreshNotifications();
      navigate(`/orders/${payment.orderId}`);
    } catch (err) {
      setError((err as Error).message);
      setProcessing(false);
    }
  };

  if (loading) {
    return <div className="mx-auto max-w-lg px-4 py-20 text-center text-slate-500">Đang kết nối cổng thanh toán Sandbox...</div>;
  }

  if (!payment) {
    return <div className="mx-auto max-w-lg px-4 py-20 text-center text-rose-600">{error || 'Không tìm thấy giao dịch.'}</div>;
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-lg">
        <div className="bg-gradient-to-r from-indigo-600 to-blue-600 p-6 text-white">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold">
              <CreditCard className="h-5 w-5" />
              {payment.provider}
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold">
              <Lock className="h-3 w-3" /> Sandbox HMAC-SHA256
            </span>
          </div>
          <div className="mt-5 text-xs text-indigo-100">Số tiền cần thanh toán</div>
          <div className="mt-1 text-3xl font-extrabold">{formatVnd(payment.amount)}</div>
        </div>

        <div className="p-6">
          <dl className="space-y-2.5 rounded-2xl bg-slate-50 p-4 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-500">Mã đơn hàng</dt>
              <dd className="font-mono font-bold text-slate-900">{payment.orderCode}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Mã giao dịch</dt>
              <dd className="font-mono text-xs font-semibold text-slate-700">{payment.transactionRef}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Trạng thái hiện tại</dt>
              <dd className="font-bold text-amber-600">{payment.status}</dd>
            </div>
          </dl>

          <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50/70 p-3.5 text-xs leading-relaxed text-blue-900">
            <div className="flex items-center gap-1.5 font-bold">
              <ShieldCheck className="h-4 w-4 text-blue-600" />
              Kịch bản kiểm thử tích hợp SOA:
            </div>
            <ul className="mt-1.5 list-disc space-y-1 pl-4">
              <li>
                <strong>Thanh toán thành công:</strong> Bắn Webhook IPN → Order chuyển <code>CONFIRMED</code> → Inventory <code>COMMIT</code> trừ kho chính thức.
              </li>
              <li>
                <strong>Thanh toán thất bại:</strong> Kích hoạt bù trừ (Compensation) → Order chuyển <code>CANCELLED</code> → Inventory <code>RELEASE</code> tự động hoàn kho & hoàn voucher.
              </li>
            </ul>
          </div>

          {error && <div className="mt-4 rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</div>}

          {payment.status === 'PENDING' ? (
            <div className="mt-6 space-y-3">
              <button
                type="button"
                disabled={processing}
                onClick={() => handleOutcome('PAID')}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-60"
              >
                <CheckCircle2 className="h-5 w-5" />
                {processing ? 'Đang gửi Webhook IPN...' : 'Xác nhận thanh toán thành công (PAID)'}
              </button>

              <button
                type="button"
                disabled={processing}
                onClick={() => handleOutcome('FAILED')}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50 py-3 text-sm font-bold text-rose-700 transition hover:bg-rose-100 disabled:opacity-60"
              >
                <XCircle className="h-5 w-5" />
                Giả lập thanh toán thất bại / Hủy (Hoàn kho tự động)
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => navigate(`/orders/${payment.orderId}`)}
              className="mt-6 w-full rounded-xl bg-indigo-600 py-3 text-sm font-bold text-white hover:bg-indigo-700"
            >
              Xem chi tiết đơn hàng
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
