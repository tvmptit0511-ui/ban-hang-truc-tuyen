import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ShoppingCart,
  User,
  Package,
  ShieldCheck,
  LogOut,
  Cpu,
  Bell,
  BookOpen,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export const Navbar: React.FC = () => {
  const { user, cartCount, unreadNotifications, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  const isActive = (path: string) =>
    location.pathname === path ? 'text-indigo-600 font-semibold' : 'text-slate-600 hover:text-indigo-600';

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-8">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <span className="text-lg font-extrabold tracking-tight text-slate-900">
                Tech<span className="text-indigo-600">Nova</span>
              </span>
              <span className="ml-1.5 hidden rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-700 sm:inline">
                SOA Store
              </span>
            </div>
          </Link>

          <nav className="hidden items-center gap-6 text-sm md:flex">
            <Link to="/" className={isActive('/')}>
              Cửa hàng
            </Link>
            {user && (
              <Link to="/orders" className={`flex items-center gap-1.5 ${isActive('/orders')}`}>
                <Package className="h-4 w-4" />
                Đơn hàng
              </Link>
            )}
            {user && (user.role === 'ADMIN' || user.role === 'STAFF') && (
              <Link
                to="/admin"
                className={`flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-600`}
              >
                <ShieldCheck className="h-4 w-4" />
                Quản trị (Admin)
              </Link>
            )}
            <a
              href={window.location.hostname === 'localhost' ? 'http://localhost:8000/docs' : '/docs'}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 text-slate-500 hover:text-indigo-600"
            >
              <BookOpen className="h-4 w-4" />
              API Docs
            </a>
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {user ? (
            <>
              <Link
                to="/cart"
                className="relative flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/60"
              >
                <ShoppingCart className="h-4 w-4 text-indigo-600" />
                <span className="hidden sm:inline">Giỏ hàng</span>
                {cartCount > 0 && (
                  <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-indigo-600 px-1.5 text-[11px] font-bold text-white">
                    {cartCount}
                  </span>
                )}
              </Link>

              <Link
                to="/account"
                className="relative flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-slate-50"
                title="Tài khoản & Thông báo"
              >
                <User className="h-4 w-4 text-slate-500" />
                <span className="hidden max-w-[120px] truncate sm:inline">{user.fullName}</span>
                {unreadNotifications > 0 && (
                  <span className="flex items-center gap-0.5 rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    <Bell className="h-2.5 w-2.5" />
                    {unreadNotifications}
                  </span>
                )}
              </Link>

              <button
                onClick={handleLogout}
                className="rounded-xl p-2 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
                title="Đăng xuất"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
              >
                Đăng nhập
              </Link>
              <Link
                to="/register"
                className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
              >
                Đăng ký
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
