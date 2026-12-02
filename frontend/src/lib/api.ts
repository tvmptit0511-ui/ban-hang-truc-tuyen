const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  error: { code: string; message: string; details?: unknown } | null;
  meta: {
    traceId: string;
    timestamp: string;
    service?: string;
    pagination?: { page: number; limit: number; total: number; totalPages: number };
  };
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getAccessToken(): string | null {
  return localStorage.getItem('technova_access_token');
}

export function setTokens(accessToken: string, refreshToken?: string): void {
  localStorage.setItem('technova_access_token', accessToken);
  if (refreshToken) {
    localStorage.setItem('technova_refresh_token', refreshToken);
  }
}

export function clearTokens(): void {
  localStorage.removeItem('technova_access_token');
  localStorage.removeItem('technova_refresh_token');
  localStorage.removeItem('technova_user');
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<ApiEnvelope<T>> {
  const token = getAccessToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const json = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!res.ok || !json?.success) {
    throw new ApiClientError(
      res.status,
      json?.error?.code || 'REQUEST_FAILED',
      json?.error?.message || `Yêu cầu thất bại (${res.status})`,
      json?.error?.details
    );
  }
  return json;
}

export function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(amount || 0);
}

export function formatDateTime(iso: string): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export const ORDER_STATUS_META: Record<string, { label: string; badge: string }> = {
  PENDING_PAYMENT: { label: 'Chờ thanh toán', badge: 'bg-amber-100 text-amber-800 border-amber-200' },
  CONFIRMED: { label: 'Đã xác nhận', badge: 'bg-blue-100 text-blue-800 border-blue-200' },
  PACKING: { label: 'Đang đóng gói', badge: 'bg-indigo-100 text-indigo-800 border-indigo-200' },
  SHIPPING: { label: 'Đang giao hàng', badge: 'bg-purple-100 text-purple-800 border-purple-200' },
  DELIVERED: { label: 'Đã giao hàng', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  CANCELLED: { label: 'Đã hủy', badge: 'bg-rose-100 text-rose-800 border-rose-200' },
  REFUNDED: { label: 'Đã hoàn tiền', badge: 'bg-slate-200 text-slate-700 border-slate-300' },
};

export const PAYMENT_STATUS_META: Record<string, { label: string; badge: string }> = {
  PENDING: { label: 'Chưa thanh toán', badge: 'bg-amber-100 text-amber-800' },
  PAID: { label: 'Đã thanh toán', badge: 'bg-emerald-100 text-emerald-800' },
  FAILED: { label: 'Thất bại', badge: 'bg-rose-100 text-rose-800' },
  CANCELLED: { label: 'Đã hủy', badge: 'bg-slate-200 text-slate-700' },
  REFUNDED: { label: 'Đã hoàn tiền', badge: 'bg-indigo-100 text-indigo-800' },
};
