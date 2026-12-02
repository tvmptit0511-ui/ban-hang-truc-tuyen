import { AppError } from './errors';
import type { ApiResponse } from './types';

export interface ServiceCallOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  traceId?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export async function callService<T>(
  baseUrl: string,
  path: string,
  options: ServiceCallOptions = {}
): Promise<T> {
  const { method = 'GET', body, traceId, headers = {}, timeoutMs = 8000 } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const url = `${baseUrl.replace(/\/$/, '')}${path}`;
  const internalKey = process.env.INTERNAL_SERVICE_KEY || 'technova-internal-service-secret-2026';

  try {
    const response = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Service-Key': internalKey,
        ...(traceId ? { 'X-Correlation-ID': traceId } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });

    const text = await response.text();
    let parsed: ApiResponse<T> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as ApiResponse<T>) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const code = parsed?.error?.code || 'UPSTREAM_SERVICE_ERROR';
      const message =
        parsed?.error?.message || `Lỗi giao tiếp với dịch vụ đích (${response.status}).`;
      throw new AppError(response.status, code, message, parsed?.error?.details);
    }

    if (parsed && parsed.success && parsed.data !== undefined) {
      return parsed.data as T;
    }

    return parsed as unknown as T;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if ((err as Error).name === 'AbortError') {
      throw new AppError(504, 'SERVICE_TIMEOUT', `Dịch vụ tại ${url} phản hồi quá thời gian cho phép.`);
    }
    throw new AppError(
      503,
      'SERVICE_UNAVAILABLE',
      `Không thể kết nối tới dịch vụ nội bộ (${url}).`,
      (err as Error).message
    );
  } finally {
    clearTimeout(timer);
  }
}
