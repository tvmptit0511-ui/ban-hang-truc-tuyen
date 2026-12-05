import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Star, Tag, Layers, ArrowUpRight, AlertTriangle } from 'lucide-react';
import { apiRequest, formatVnd } from '../lib/api';

interface Category {
  id: string;
  name: string;
  slug: string;
  productCount: number;
}

interface Variant {
  id: string;
  skuCode: string;
  variantName: string;
  price: number;
  compareAtPrice: number | null;
}

interface Product {
  id: string;
  name: string;
  slug: string;
  brand: string;
  shortDescription: string;
  thumbnailUrl: string;
  category: { id: string; name: string; slug: string };
  minPrice: number;
  avgRating: number;
  reviewCount: number;
  variants: Variant[];
}

interface Voucher {
  code: string;
  title: string;
  minOrderValue: number;
}

export const HomePage: React.FC = () => {
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [stockMap, setStockMap] = useState<Record<string, { availableQty: number; lowStock: boolean }>>({});
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [selectedCategory, setSelectedCategory] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('newest');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      apiRequest<Category[]>('/api/categories'),
      apiRequest<Voucher[]>('/api/vouchers/public').catch(() => ({ data: [] as Voucher[] })),
    ])
      .then(([catRes, vRes]) => {
        setCategories(catRes.data);
        setVouchers(vRes.data);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({ sort, limit: '24' });
        if (selectedCategory) params.set('category', selectedCategory);
        if (search.trim()) params.set('search', search.trim());

        const res = await apiRequest<Product[]>(`/api/products?${params.toString()}`);
        setProducts(res.data);

        const allSkuIds = res.data.flatMap((p) => p.variants.map((v) => v.id));
        if (allSkuIds.length > 0) {
          const invRes = await apiRequest<Record<string, { availableQty: number; lowStock: boolean }>>(
            '/api/inventory/batch',
            { method: 'POST', body: { skuIds: allSkuIds } }
          ).catch(() => ({ data: {} }));
          setStockMap(invRes.data);
        }
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [selectedCategory, search, sort]);

  const getProductTotalStock = (p: Product) =>
    p.variants.reduce((sum, v) => sum + (stockMap[v.id]?.availableQty ?? 0), 0);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-indigo-950 to-indigo-900 p-8 text-white shadow-lg sm:p-10">
        <div className="max-w-2xl">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-indigo-200 ring-1 ring-white/20">
            <Layers className="h-3.5 w-3.5" />
            Kiến trúc hướng dịch vụ (SOA) — 6 dịch vụ độc lập & API Gateway
          </div>
          <h1 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-4xl">
            Công nghệ chính hãng, đặt hàng tức thì & kiểm soát tồn kho thời gian thực
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-indigo-100/90 sm:text-base">
            Trải nghiệm đầy đủ quy trình tích hợp SOA: Kiểm tra & giữ chỗ tồn kho tự động, áp dụng mã giảm giá,
            thanh toán Sandbox IPN có chữ ký HMAC và cơ chế bù trừ hoàn kho tức thời.
          </p>
        </div>

        {vouchers.length > 0 && (
          <div className="mt-6 flex flex-wrap gap-2.5">
            {vouchers.map((v) => (
              <div
                key={v.code}
                className="flex items-center gap-2 rounded-xl bg-white/10 px-3.5 py-2 text-xs backdrop-blur-sm ring-1 ring-white/15"
              >
                <Tag className="h-3.5 w-3.5 text-amber-300" />
                <span className="font-mono font-bold text-amber-300">{v.code}</span>
                <span className="text-indigo-100">{v.title}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Filter & Search Bar */}
      <section className="mt-8 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setSelectedCategory('')}
            className={`rounded-xl px-4 py-2 text-sm font-medium transition ${
              selectedCategory === ''
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            Tất cả
          </button>
          {categories.map((c) => (
            <button
              key={c.id}
              onClick={() => setSelectedCategory(c.slug)}
              className={`rounded-xl px-4 py-2 text-sm font-medium transition ${
                selectedCategory === c.slug
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
              }`}
            >
              {c.name} <span className="ml-1 opacity-70">({c.productCount})</span>
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm iPhone, MacBook, Sony..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-4 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 sm:w-64"
            />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-indigo-500"
          >
            <option value="newest">Mới nhất</option>
            <option value="price_asc">Giá tăng dần</option>
            <option value="price_desc">Giá giảm dần</option>
            <option value="name_asc">Tên A-Z</option>
          </select>
        </div>
      </section>

      {error && (
        <div className="mt-6 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Product Grid */}
      {loading ? (
        <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-80 animate-pulse rounded-2xl bg-slate-200/70" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="mt-12 rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-slate-500">
          Không tìm thấy sản phẩm phù hợp với bộ lọc hiện tại.
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {products.map((product) => {
            const totalStock = getProductTotalStock(product);
            return (
              <Link
                key={product.id}
                to={`/products/${product.slug}`}
                className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md"
              >
                <div className="relative aspect-[4/3] overflow-hidden bg-slate-100">
                  <img
                    src={product.thumbnailUrl}
                    alt={product.name}
                    onError={(e) => {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src = 'https://images.unsplash.com/photo-1592750475338-74b7b21085ab?auto=format&fit=crop&w=900&q=80';
                    }}
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                  <span className="absolute left-3 top-3 rounded-lg bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-slate-700 backdrop-blur-sm">
                    {product.brand}
                  </span>
                  <span
                    className={`absolute right-3 top-3 rounded-lg px-2 py-1 text-[11px] font-semibold ${
                      totalStock === 0
                        ? 'bg-rose-600 text-white'
                        : totalStock <= 5
                        ? 'bg-amber-500 text-white'
                        : 'bg-emerald-600/90 text-white'
                    }`}
                  >
                    {totalStock === 0 ? 'Hết hàng' : `Còn ${totalStock}`}
                  </span>
                </div>

                <div className="flex flex-1 flex-col p-4">
                  <div className="text-xs font-medium text-indigo-600">{product.category.name}</div>
                  <h3 className="mt-1 line-clamp-1 text-base font-bold text-slate-900 group-hover:text-indigo-600">
                    {product.name}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-500">{product.shortDescription}</p>

                  <div className="mt-auto pt-4">
                    <div className="flex items-center justify-between">
                      <span className="text-lg font-extrabold text-slate-900">{formatVnd(product.minPrice)}</span>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-500">
                        <Star className="h-3.5 w-3.5 fill-amber-400" />
                        {product.avgRating > 0 ? product.avgRating : 'Mới'}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
                      <span>{product.variants.length} phiên bản</span>
                      <span className="inline-flex items-center gap-0.5 font-semibold text-indigo-600">
                        Xem chi tiết <ArrowUpRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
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
