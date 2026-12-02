import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiRequest, clearTokens, getAccessToken, setTokens } from '../lib/api';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  phone?: string;
  role: 'CUSTOMER' | 'STAFF' | 'ADMIN';
}

interface AuthContextValue {
  user: UserProfile | null;
  cartCount: number;
  unreadNotifications: number;
  loading: boolean;
  login: (email: string, password: string) => Promise<UserProfile>;
  register: (data: { email: string; password: string; fullName: string; phone?: string }) => Promise<UserProfile>;
  logout: () => Promise<void>;
  refreshCartCount: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(() => {
    const raw = localStorage.getItem('technova_user');
    return raw ? (JSON.parse(raw) as UserProfile) : null;
  });
  const [cartCount, setCartCount] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [loading, setLoading] = useState(true);

  const refreshCartCount = useCallback(async () => {
    if (!getAccessToken()) {
      setCartCount(0);
      return;
    }
    try {
      const res = await apiRequest<{ itemCount: number }>('/api/cart');
      setCartCount(res.data.itemCount || 0);
    } catch {
      setCartCount(0);
    }
  }, []);

  const refreshNotifications = useCallback(async () => {
    if (!getAccessToken()) {
      setUnreadNotifications(0);
      return;
    }
    try {
      const res = await apiRequest<Array<{ isRead: boolean }>>('/api/notifications');
      setUnreadNotifications(res.data.filter((n) => !n.isRead).length);
    } catch {
      setUnreadNotifications(0);
    }
  }, []);

  useEffect(() => {
    const init = async () => {
      if (!getAccessToken()) {
        setLoading(false);
        return;
      }
      try {
        const res = await apiRequest<UserProfile>('/api/users/me');
        setUser(res.data);
        localStorage.setItem('technova_user', JSON.stringify(res.data));
        await Promise.all([refreshCartCount(), refreshNotifications()]);
      } catch {
        clearTokens();
        setUser(null);
      } finally {
        setLoading(false);
      }
    };
    init();
  }, [refreshCartCount, refreshNotifications]);

  const login = async (email: string, password: string) => {
    const res = await apiRequest<{ user: UserProfile; accessToken: string; refreshToken: string }>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    setTokens(res.data.accessToken, res.data.refreshToken);
    setUser(res.data.user);
    localStorage.setItem('technova_user', JSON.stringify(res.data.user));
    await Promise.all([refreshCartCount(), refreshNotifications()]);
    return res.data.user;
  };

  const register = async (data: { email: string; password: string; fullName: string; phone?: string }) => {
    const res = await apiRequest<{ user: UserProfile; accessToken: string; refreshToken: string }>(
      '/api/auth/register',
      { method: 'POST', body: data }
    );
    setTokens(res.data.accessToken, res.data.refreshToken);
    setUser(res.data.user);
    localStorage.setItem('technova_user', JSON.stringify(res.data.user));
    await Promise.all([refreshCartCount(), refreshNotifications()]);
    return res.data.user;
  };

  const logout = async () => {
    try {
      const refreshToken = localStorage.getItem('technova_refresh_token');
      await apiRequest('/api/auth/logout', { method: 'POST', body: { refreshToken } });
    } catch {
      // Ignore logout network error
    }
    clearTokens();
    setUser(null);
    setCartCount(0);
    setUnreadNotifications(0);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        cartCount,
        unreadNotifications,
        loading,
        login,
        register,
        logout,
        refreshCartCount,
        refreshNotifications,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
