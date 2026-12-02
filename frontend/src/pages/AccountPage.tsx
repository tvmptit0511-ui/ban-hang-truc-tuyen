import React, { useEffect, useState } from 'react';
import { Bell, MapPin, Plus, Trash2, User } from 'lucide-react';
import { apiRequest, formatDateTime } from '../lib/api';
import { useAuth } from '../context/AuthContext';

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

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export const AccountPage: React.FC = () => {
  const { user, refreshNotifications } = useAuth();
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [newAddr, setNewAddr] = useState({
    recipientName: user?.fullName || '',
    phone: '',
    province: 'Hà Nội',
    district: '',
    ward: '',
    streetAddress: '',
    isDefault: true,
  });

  const loadAll = async () => {
    const [aRes, nRes] = await Promise.all([
      apiRequest<Address[]>('/api/users/me/addresses').catch(() => ({ data: [] as Address[] })),
      apiRequest<NotificationItem[]>('/api/notifications').catch(() => ({ data: [] as NotificationItem[] })),
    ]);
    setAddresses(aRes.data);
    setNotifications(nRes.data);
  };

  useEffect(() => {
    loadAll();
  }, []);

  const addAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/users/me/addresses', { method: 'POST', body: newAddr });
    setNewAddr({ ...newAddr, streetAddress: '', district: '', ward: '' });
    await loadAll();
  };

  const removeAddress = async (id: string) => {
    await apiRequest(`/api/users/me/addresses/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const markRead = async (id: string) => {
    await apiRequest(`/api/notifications/${id}/read`, { method: 'PATCH' });
    await Promise.all([loadAll(), refreshNotifications()]);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-extrabold text-slate-900">Tài khoản & Thông báo</h1>

      <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-2">
        {/* Profile + Address Book */}
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <User className="h-4 w-4 text-indigo-600" /> Hồ sơ người dùng
            </h2>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-500">Họ tên</dt>
                <dd className="font-semibold text-slate-900">{user?.fullName}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Email</dt>
                <dd className="font-semibold text-slate-900">{user?.email}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Vai trò (RBAC)</dt>
                <dd className="rounded-md bg-indigo-50 px-2 py-0.5 font-mono text-xs font-bold text-indigo-700">
                  {user?.role}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <MapPin className="h-4 w-4 text-indigo-600" /> Sổ địa chỉ giao hàng
            </h2>
            <div className="mt-4 space-y-3">
              {addresses.map((a) => (
                <div key={a.id} className="flex items-start justify-between rounded-xl border border-slate-100 bg-slate-50 p-3.5 text-sm">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {a.recipientName} — {a.phone}
                      {a.isDefault && (
                        <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                          Mặc định
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600">
                      {a.streetAddress}, {a.ward}, {a.district}, {a.province}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeAddress(a.id)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>

            <form onSubmit={addAddress} className="mt-5 space-y-3 border-t border-slate-100 pt-4">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Thêm địa chỉ mới</div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  required
                  placeholder="Tên người nhận"
                  value={newAddr.recipientName}
                  onChange={(e) => setNewAddr({ ...newAddr, recipientName: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  required
                  placeholder="Số điện thoại"
                  value={newAddr.phone}
                  onChange={(e) => setNewAddr({ ...newAddr, phone: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  required
                  placeholder="Tỉnh / Thành phố"
                  value={newAddr.province}
                  onChange={(e) => setNewAddr({ ...newAddr, province: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  required
                  placeholder="Quận / Huyện"
                  value={newAddr.district}
                  onChange={(e) => setNewAddr({ ...newAddr, district: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  required
                  placeholder="Phường / Xã"
                  value={newAddr.ward}
                  onChange={(e) => setNewAddr({ ...newAddr, ward: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  required
                  placeholder="Số nhà, tên đường"
                  value={newAddr.streetAddress}
                  onChange={(e) => setNewAddr({ ...newAddr, streetAddress: e.target.value })}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
              >
                <Plus className="h-3.5 w-3.5" /> Lưu địa chỉ
              </button>
            </form>
          </div>
        </div>

        {/* Notifications */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Bell className="h-4 w-4 text-indigo-600" /> Thông báo hệ thống (Notification Service)
          </h2>
          <div className="mt-4 space-y-3">
            {notifications.length === 0 ? (
              <p className="text-sm text-slate-500">Chưa có thông báo nào.</p>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  onClick={() => !n.isRead && markRead(n.id)}
                  className={`cursor-pointer rounded-xl border p-4 transition ${
                    n.isRead
                      ? 'border-slate-100 bg-slate-50/70 text-slate-600'
                      : 'border-indigo-200 bg-indigo-50/50 text-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold">{n.title}</span>
                    {!n.isRead && <span className="h-2 w-2 rounded-full bg-indigo-600" />}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed">{n.message}</p>
                  <div className="mt-2 text-[11px] text-slate-400">{formatDateTime(n.createdAt)}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
