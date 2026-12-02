import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Package,
  Boxes,
  Tag,
  CreditCard,
  ShoppingBag,
  Download,
  Activity,
  Plus,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { apiRequest, formatDateTime, formatVnd, getAccessToken, ORDER_STATUS_META, PAYMENT_STATUS_META } from '../lib/api';

type AdminTab = 'overview' | 'orders' | 'products' | 'inventory' | 'vouchers' | 'payments';

interface AnalyticsData {
  summary: {
    totalOrders: number;
    confirmedOrders: number;
    cancelledOrders: number;
    paidRevenue: number;
    grossRevenue: number;
    avgOrderValue: number;
  };
  dailyRevenue: Array<{ date: string; orders: number; revenue: number }>;
  topProducts: Array<{ productName: string; skuCode: string; totalSold: number; totalRevenue: number }>;
  lowStockCount: number;
  lowStockItems: Array<{ skuCode: string; productName: string; availableQty: number; lowStockThreshold: number }>;
}

interface ServiceHealth {
  overallStatus: string;
  services: Array<{ name: string; url: string; status: string; database: string; latencyMs: number }>;
}

interface AdminOrder {
  id: string;
  orderCode: string;
  customerName: string;
  customerEmail: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  totalAmount: number;
  createdAt: string;
  items: Array<{ productName: string; quantity: number }>;
}

interface StockRow {
  skuId: string;
  skuCode: string;
  productName: string;
  availableQty: number;
  reservedQty: number;
  lowStockThreshold: number;
  isLowStock: boolean;
}

interface VoucherRow {
  id: string;
  code: string;
  title: string;
  discountType: string;
  discountValue: number;
  minOrderValue: number;
  usageLimit: number;
  usedCount: number;
  isActive: boolean;
}

interface PaymentRow {
  id: string;
  orderCode: string;
  transactionRef: string;
  provider: string;
  method: string;
  amount: number;
  status: string;
  createdAt: string;
}

interface CategoryOption {
  id: string;
  name: string;
}

interface ProductRow {
  id: string;
  name: string;
  brand: string;
  category: { name: string };
  minPrice: number;
  variants: Array<{ skuCode: string; variantName: string; price: number }>;
}

export const AdminPage: React.FC = () => {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [health, setHealth] = useState<ServiceHealth | null>(null);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [inventory, setInventory] = useState<StockRow[]>([]);
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [vouchers, setVouchers] = useState<VoucherRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [statusMsg, setStatusMsg] = useState('');

  // Forms
  const [importForm, setImportForm] = useState({ skuId: '', quantity: 10, note: 'Nhập bổ sung hàng định kỳ' });
  const [newVoucher, setNewVoucher] = useState({
    code: '',
    title: '',
    discountType: 'PERCENT' as 'PERCENT' | 'FIXED',
    discountValue: 10,
    maxDiscount: 300000,
    minOrderValue: 1000000,
    usageLimit: 50,
  });
  const [newProduct, setNewProduct] = useState({
    categoryId: '',
    name: '',
    brand: '',
    shortDescription: '',
    skuCode: '',
    variantName: 'Tiêu chuẩn',
    price: 9990000,
    initialStock: 15,
  });

  const loadTab = async (target: AdminTab) => {
    setStatusMsg('');
    if (target === 'overview') {
      const [aRes, hRes] = await Promise.all([
        apiRequest<AnalyticsData>('/api/admin/analytics/revenue?days=14'),
        apiRequest<ServiceHealth>('/health/services'),
      ]);
      setAnalytics(aRes.data);
      setHealth(hRes.data);
    } else if (target === 'orders') {
      const res = await apiRequest<AdminOrder[]>('/api/admin/orders');
      setOrders(res.data);
    } else if (target === 'inventory') {
      const res = await apiRequest<StockRow[]>('/api/admin/inventory');
      setInventory(res.data);
      if (res.data.length > 0 && !importForm.skuId) {
        setImportForm((f) => ({ ...f, skuId: res.data[0].skuId }));
      }
    } else if (target === 'products') {
      const [pRes, cRes] = await Promise.all([
        apiRequest<ProductRow[]>('/api/products?limit=50'),
        apiRequest<CategoryOption[]>('/api/categories'),
      ]);
      setProducts(pRes.data);
      setCategories(cRes.data);
      if (cRes.data.length > 0 && !newProduct.categoryId) {
        setNewProduct((p) => ({ ...p, categoryId: cRes.data[0].id }));
      }
    } else if (target === 'vouchers') {
      const res = await apiRequest<VoucherRow[]>('/api/admin/vouchers');
      setVouchers(res.data);
    } else if (target === 'payments') {
      const res = await apiRequest<PaymentRow[]>('/api/admin/payments');
      setPayments(res.data);
    }
  };

  useEffect(() => {
    loadTab(tab).catch((err) => setStatusMsg((err as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const handleUpdateOrderStatus = async (orderId: string, status: string) => {
    await apiRequest(`/api/admin/orders/${orderId}/status`, { method: 'PATCH', body: { status } });
    setStatusMsg(`Đã cập nhật trạng thái đơn sang ${status}`);
    await loadTab('orders');
  };

  const handleImportStock = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/admin/inventory/import', {
      method: 'POST',
      body: { skuId: importForm.skuId, quantity: Number(importForm.quantity), note: importForm.note },
    });
    setStatusMsg('Nhập kho thành công!');
    await loadTab('inventory');
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/admin/products', {
      method: 'POST',
      body: {
        categoryId: newProduct.categoryId,
        name: newProduct.name,
        brand: newProduct.brand,
        shortDescription: newProduct.shortDescription,
        description: newProduct.shortDescription,
        variants: [
          {
            skuCode: newProduct.skuCode,
            variantName: newProduct.variantName,
            price: Number(newProduct.price),
            initialStock: Number(newProduct.initialStock),
          },
        ],
      },
    });
    setStatusMsg('Đã thêm sản phẩm mới và tự động khởi tạo tồn kho trên Inventory Service!');
    setNewProduct((p) => ({ ...p, name: '', brand: '', shortDescription: '', skuCode: '' }));
    await loadTab('products');
  };

  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/admin/vouchers', {
      method: 'POST',
      body: {
        ...newVoucher,
        discountValue: Number(newVoucher.discountValue),
        maxDiscount: newVoucher.discountType === 'PERCENT' ? Number(newVoucher.maxDiscount) : null,
        minOrderValue: Number(newVoucher.minOrderValue),
        usageLimit: Number(newVoucher.usageLimit),
      },
    });
    setStatusMsg(`Đã tạo mã giảm giá ${newVoucher.code.toUpperCase()}!`);
    setNewVoucher({ ...newVoucher, code: '', title: '' });
    await loadTab('vouchers');
  };

  const handleExportCsv = async () => {
    const token = getAccessToken();
    const res = await fetch('/api/admin/analytics/export?days=30', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'technova-revenue-report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Thống kê & SOA Health', icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'orders', label: 'Đơn hàng', icon: <Package className="h-4 w-4" /> },
    { id: 'products', label: 'Sản phẩm', icon: <ShoppingBag className="h-4 w-4" /> },
    { id: 'inventory', label: 'Tồn kho', icon: <Boxes className="h-4 w-4" /> },
    { id: 'vouchers', label: 'Mã giảm giá', icon: <Tag className="h-4 w-4" /> },
    { id: 'payments', label: 'Thanh toán', icon: <CreditCard className="h-4 w-4" /> },
  ];

  const maxDailyRev = Math.max(1, ...(analytics?.dailyRevenue.map((d) => d.revenue) || [1]));

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Trung tâm Quản trị TechNova (Admin Portal)</h1>
          <p className="text-sm text-slate-500">Điều hành tập trung 6 dịch vụ SOA qua API Gateway</p>
        </div>
        <button
          onClick={() => loadTab(tab)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Làm mới dữ liệu
        </button>
      </div>

      {/* Tabs */}
      <div className="mt-6 flex flex-wrap gap-2 border-b border-slate-200 pb-4">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
              tab === t.id
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {statusMsg && (
        <div className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">{statusMsg}</div>
      )}

      {/* TAB 1: OVERVIEW & SOA HEALTH */}
      {tab === 'overview' && analytics && (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">Doanh thu ghi nhận</div>
              <div className="mt-2 text-2xl font-extrabold text-indigo-600">{formatVnd(analytics.summary.grossRevenue)}</div>
              <div className="mt-1 text-xs text-slate-500">Đã thu tiền: {formatVnd(analytics.summary.paidRevenue)}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">Tổng số đơn hàng</div>
              <div className="mt-2 text-2xl font-extrabold text-slate-900">{analytics.summary.totalOrders}</div>
              <div className="mt-1 text-xs text-emerald-600">
                Hợp lệ: {analytics.summary.confirmedOrders} • Hủy: {analytics.summary.cancelledOrders}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">Giá trị đơn trung bình</div>
              <div className="mt-2 text-2xl font-extrabold text-slate-900">{formatVnd(analytics.summary.avgOrderValue)}</div>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-amber-800">
                <AlertTriangle className="h-4 w-4" /> Cảnh báo tồn thấp
              </div>
              <div className="mt-2 text-2xl font-extrabold text-amber-700">{analytics.lowStockCount} SKU</div>
              <div className="mt-1 text-xs text-amber-800">Từ Inventory Service</div>
            </div>
          </div>

          {/* Daily Revenue Chart + Top Products */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-2">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Biểu đồ doanh thu 14 ngày gần nhất</h2>
                <button
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-600"
                >
                  <Download className="h-3.5 w-3.5" /> Xuất báo cáo CSV
                </button>
              </div>
              <div className="mt-6 flex h-56 items-end gap-3 border-b border-slate-100 pb-2">
                {analytics.dailyRevenue.map((d) => {
                  const pct = Math.max(8, Math.round((d.revenue / maxDailyRev) * 100));
                  return (
                    <div key={d.date} className="flex flex-1 flex-col items-center gap-2">
                      <div className="text-[10px] font-bold text-indigo-700">{(d.revenue / 1000000).toFixed(1)}tr</div>
                      <div className="flex h-40 w-full items-end justify-center">
                        <div
                          style={{ height: `${pct}%` }}
                          className="w-full max-w-[42px] rounded-t-lg bg-gradient-to-t from-indigo-600 to-blue-400 transition-all"
                          title={`${d.date}: ${formatVnd(d.revenue)} (${d.orders} đơn)`}
                        />
                      </div>
                      <div className="text-[11px] text-slate-500">{d.date.slice(5)}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <h2 className="text-base font-bold text-slate-900">Top sản phẩm bán chạy</h2>
              <div className="mt-4 space-y-3">
                {analytics.topProducts.map((p, idx) => (
                  <div key={idx} className="flex items-center justify-between rounded-xl bg-slate-50 p-3 text-sm">
                    <div className="min-w-0 pr-2">
                      <div className="truncate font-semibold text-slate-900">{p.productName}</div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {p.skuCode} • Đã bán: {p.totalSold}
                      </div>
                    </div>
                    <div className="shrink-0 font-bold text-indigo-600">{formatVnd(p.totalRevenue)}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* SOA Service Health Monitor */}
          {health && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <Activity className="h-4 w-4 text-emerald-600" />
                  Giám sát sức khỏe 6 Dịch vụ SOA (GET /health/services)
                </h2>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-bold ${
                    health.overallStatus === 'HEALTHY'
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {health.overallStatus}
                </span>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {health.services.map((s) => (
                  <div key={s.name} className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 p-3.5">
                    <div>
                      <div className="font-mono text-sm font-bold text-slate-900">{s.name}-service</div>
                      <div className="text-xs text-slate-500">
                        DB: {s.database} • {s.latencyMs}ms
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        s.status === 'UP' ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {s.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ORDERS */}
      {tab === 'orders' && (
        <div className="mt-6 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Mã đơn</th>
                <th className="px-4 py-3">Khách hàng</th>
                <th className="px-4 py-3">Tổng tiền</th>
                <th className="px-4 py-3">Thanh toán</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Cập nhật trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orders.map((o) => {
                const st = ORDER_STATUS_META[o.status] || { label: o.status, badge: 'bg-slate-100' };
                const pst = PAYMENT_STATUS_META[o.paymentStatus] || { label: o.paymentStatus, badge: 'bg-slate-100' };
                return (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-bold text-slate-900">
                      {o.orderCode}
                      <div className="font-sans text-[11px] font-normal text-slate-400">{formatDateTime(o.createdAt)}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{o.customerName}</div>
                      <div className="text-xs text-slate-500">{o.customerEmail}</div>
                    </td>
                    <td className="px-4 py-3 font-bold text-indigo-600">{formatVnd(o.totalAmount)}</td>
                    <td className="px-4 py-3">
                      <div className="text-xs font-medium">{o.paymentMethod}</div>
                      <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${pst.badge}`}>
                        {pst.label}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${st.badge}`}>{st.label}</span>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={o.status}
                        onChange={(e) => handleUpdateOrderStatus(o.id, e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium"
                      >
                        <option value="PENDING_PAYMENT">Chờ thanh toán</option>
                        <option value="CONFIRMED">Đã xác nhận</option>
                        <option value="PACKING">Đang đóng gói</option>
                        <option value="SHIPPING">Đang giao hàng</option>
                        <option value="DELIVERED">Đã giao hàng</option>
                        <option value="CANCELLED">Đã hủy</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 3: PRODUCTS */}
      {tab === 'products' && (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
          <form onSubmit={handleCreateProduct} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="flex items-center gap-1.5 text-base font-bold text-slate-900">
              <Plus className="h-4 w-4 text-indigo-600" /> Thêm sản phẩm mới
            </h2>
            <p className="text-xs text-slate-500">Tự động đồng bộ tạo SKU tồn kho sang Inventory Service</p>
            <select
              required
              value={newProduct.categoryId}
              onChange={(e) => setNewProduct({ ...newProduct, categoryId: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              required
              placeholder="Tên sản phẩm (VD: MacBook Pro M4)"
              value={newProduct.name}
              onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <input
              required
              placeholder="Thương hiệu (VD: Apple)"
              value={newProduct.brand}
              onChange={(e) => setNewProduct({ ...newProduct, brand: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <input
              required
              placeholder="Mô tả ngắn"
              value={newProduct.shortDescription}
              onChange={(e) => setNewProduct({ ...newProduct, shortDescription: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                placeholder="Mã SKU (VD: MBP-M4-512)"
                value={newProduct.skuCode}
                onChange={(e) => setNewProduct({ ...newProduct, skuCode: e.target.value.toUpperCase() })}
                className="rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs uppercase"
              />
              <input
                required
                placeholder="Tên biến thể"
                value={newProduct.variantName}
                onChange={(e) => setNewProduct({ ...newProduct, variantName: e.target.value })}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                required
                min={1000}
                placeholder="Giá bán (VND)"
                value={newProduct.price}
                onChange={(e) => setNewProduct({ ...newProduct, price: Number(e.target.value) })}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                type="number"
                required
                min={0}
                placeholder="Tồn kho đầu kỳ"
                value={newProduct.initialStock}
                onChange={(e) => setNewProduct({ ...newProduct, initialStock: Number(e.target.value) })}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <button type="submit" className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white hover:bg-indigo-700">
              Lưu sản phẩm & Đồng bộ kho
            </button>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white lg:col-span-2">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Sản phẩm</th>
                  <th className="px-4 py-3">Danh mục</th>
                  <th className="px-4 py-3">Giá từ</th>
                  <th className="px-4 py-3">Biến thể (SKU)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {p.name}
                      <div className="text-xs font-normal text-slate-400">{p.brand}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{p.category.name}</td>
                    <td className="px-4 py-3 font-bold text-indigo-600">{formatVnd(p.minPrice)}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{p.variants.map((v) => v.skuCode).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: INVENTORY */}
      {tab === 'inventory' && (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
          <form onSubmit={handleImportStock} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-base font-bold text-slate-900">Nhập bổ sung tồn kho</h2>
            <select
              value={importForm.skuId}
              onChange={(e) => setImportForm({ ...importForm, skuId: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            >
              {inventory.map((s) => (
                <option key={s.skuId} value={s.skuId}>
                  {s.skuCode} — {s.productName} (Còn {s.availableQty})
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              required
              value={importForm.quantity}
              onChange={(e) => setImportForm({ ...importForm, quantity: Number(e.target.value) })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              placeholder="Số lượng nhập"
            />
            <input
              type="text"
              value={importForm.note}
              onChange={(e) => setImportForm({ ...importForm, note: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              placeholder="Ghi chú phiếu nhập"
            />
            <button type="submit" className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700">
              Xác nhận nhập kho
            </button>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white lg:col-span-2">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">SKU / Sản phẩm</th>
                  <th className="px-4 py-3 text-right">Khả dụng</th>
                  <th className="px-4 py-3 text-right">Đang giữ chỗ</th>
                  <th className="px-4 py-3">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {inventory.map((s) => (
                  <tr key={s.skuId}>
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-bold text-indigo-700">{s.skuCode}</div>
                      <div className="text-xs text-slate-700">{s.productName}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-extrabold text-slate-900">{s.availableQty}</td>
                    <td className="px-4 py-3 text-right font-semibold text-amber-600">{s.reservedQty}</td>
                    <td className="px-4 py-3">
                      {s.isLowStock ? (
                        <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-700">
                          Tồn thấp (≤{s.lowStockThreshold})
                        </span>
                      ) : (
                        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
                          Ổn định
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: VOUCHERS */}
      {tab === 'vouchers' && (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
          <form onSubmit={handleCreateVoucher} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-base font-bold text-slate-900">Tạo mã giảm giá mới</h2>
            <input
              required
              placeholder="Mã voucher (VD: SALE2026)"
              value={newVoucher.code}
              onChange={(e) => setNewVoucher({ ...newVoucher, code: e.target.value.toUpperCase() })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm uppercase"
            />
            <input
              required
              placeholder="Mô tả ưu đãi"
              value={newVoucher.title}
              onChange={(e) => setNewVoucher({ ...newVoucher, title: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={newVoucher.discountType}
                onChange={(e) => setNewVoucher({ ...newVoucher, discountType: e.target.value as 'PERCENT' | 'FIXED' })}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="PERCENT">Phần trăm (%)</option>
                <option value="FIXED">Số tiền cố định</option>
              </select>
              <input
                type="number"
                required
                min={1}
                placeholder="Giá trị giảm"
                value={newVoucher.discountValue}
                onChange={(e) => setNewVoucher({ ...newVoucher, discountValue: Number(e.target.value) })}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={0}
                placeholder="Đơn tối thiểu"
                value={newVoucher.minOrderValue}
                onChange={(e) => setNewVoucher({ ...newVoucher, minOrderValue: Number(e.target.value) })}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                type="number"
                min={1}
                placeholder="Giới hạn lượt dùng"
                value={newVoucher.usageLimit}
                onChange={(e) => setNewVoucher({ ...newVoucher, usageLimit: Number(e.target.value) })}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <button type="submit" className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white hover:bg-indigo-700">
              Tạo mã giảm giá
            </button>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white lg:col-span-2">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Mã</th>
                  <th className="px-4 py-3">Mô tả</th>
                  <th className="px-4 py-3">Lượt dùng</th>
                  <th className="px-4 py-3">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vouchers.map((v) => (
                  <tr key={v.id}>
                    <td className="px-4 py-3 font-mono font-bold text-indigo-700">{v.code}</td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      {v.title}
                      <div className="text-slate-400">Đơn tối thiểu: {formatVnd(v.minOrderValue)}</div>
                    </td>
                    <td className="px-4 py-3 font-semibold">
                      {v.usedCount} / {v.usageLimit}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        onClick={async () => {
                          await apiRequest(`/api/admin/vouchers/${v.id}/toggle`, { method: 'PATCH' });
                          await loadTab('vouchers');
                        }}
                        className={`rounded-full px-3 py-0.5 text-xs font-bold ${
                          v.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {v.isActive ? 'Đang bật' : 'Đã tắt'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 6: PAYMENTS */}
      {tab === 'payments' && (
        <div className="mt-6 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Mã giao dịch</th>
                <th className="px-4 py-3">Mã đơn</th>
                <th className="px-4 py-3">Cổng / Phương thức</th>
                <th className="px-4 py-3">Số tiền</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Thời gian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.map((p) => {
                const pst = PAYMENT_STATUS_META[p.status] || { label: p.status, badge: 'bg-slate-100' };
                return (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-mono text-xs font-bold text-slate-800">{p.transactionRef}</td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-indigo-700">{p.orderCode}</td>
                    <td className="px-4 py-3 text-xs">{p.provider}</td>
                    <td className="px-4 py-3 font-bold text-slate-900">{formatVnd(p.amount)}</td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${pst.badge}`}>{pst.label}</span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(p.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
