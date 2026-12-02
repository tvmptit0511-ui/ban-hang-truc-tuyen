import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Navbar } from './components/Navbar';
import { HomePage } from './pages/HomePage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { CartCheckoutPage } from './pages/CartCheckoutPage';
import { SandboxPayPage } from './pages/SandboxPayPage';
import { OrdersPage, OrderDetailPage } from './pages/OrdersPage';
import { AccountPage } from './pages/AccountPage';
import { AdminPage } from './pages/AdminPage';

const RequireAuthRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading } = useAuth();
  if (loading) return <div className="py-20 text-center text-slate-500">Đang kiểm tra phiên đăng nhập...</div>;
  return user ? <>{children}</> : <Navigate to="/login" replace />;
};

const RequireAdminRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading } = useAuth();
  if (loading) return <div className="py-20 text-center text-slate-500">Đang kiểm tra quyền truy cập...</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'ADMIN' && user.role !== 'STAFF') return <Navigate to="/" replace />;
  return <>{children}</>;
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <BrowserRouter>
        <div className="flex min-h-screen flex-col bg-slate-50">
          <Navbar />
          <main className="flex-1">
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/products/:slug" element={<ProductDetailPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/sandbox-pay/:paymentId" element={<SandboxPayPage />} />
              <Route
                path="/cart"
                element={
                  <RequireAuthRoute>
                    <CartCheckoutPage />
                  </RequireAuthRoute>
                }
              />
              <Route
                path="/orders"
                element={
                  <RequireAuthRoute>
                    <OrdersPage />
                  </RequireAuthRoute>
                }
              />
              <Route
                path="/orders/:id"
                element={
                  <RequireAuthRoute>
                    <OrderDetailPage />
                  </RequireAuthRoute>
                }
              />
              <Route
                path="/account"
                element={
                  <RequireAuthRoute>
                    <AccountPage />
                  </RequireAuthRoute>
                }
              />
              <Route
                path="/admin"
                element={
                  <RequireAdminRoute>
                    <AdminPage />
                  </RequireAdminRoute>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>
          <footer className="border-t border-slate-200 bg-white py-6 text-center text-xs text-slate-500">
            TechNova Store — Đồ án môn Phát triển Phần mềm Hướng Dịch vụ (SOA) • Đề tài 01
          </footer>
        </div>
      </BrowserRouter>
    </AuthProvider>
  );
};

export default App;
