import React, { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ShoppingCart,
  CheckCircle2,
  Star,
  ArrowLeft,
  PackageCheck,
  AlertCircle,
} from 'lucide-react';
import { apiRequest, formatDateTime, formatVnd } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface ProductDetail {
  id: string;
  name: string;
  slug: string;
  brand: string;
  shortDescription: string;
  description: string;
  thumbnailUrl: string;
  specs: Record<string, string>;
  category: { id: string; name: string; slug: string };
  avgRating: number;
  reviewCount: number;
  variants: Array<{
    id: string;
    skuCode: string;
    variantName: string;
    color: string | null;
    storage: string | null;
    price: number;
    compareAtPrice: number | null;
  }>;
  reviews: Array<{
    id: string;
    userName: string;
    rating: number;
    comment: string;
    verifiedPurchase: boolean;
    createdAt: string;
  }>;
}

export const ProductDetailPage: React.FC = () => {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { user, refreshCartCount } = useAuth();

  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [selectedSkuId, setSelectedSkuId] = useState('');
  const [stockMap, setStockMap] = useState<Record<string, { availableQty: number; reservedQty: number }>>({});
  const [quantity, setQuantity] = useState(1);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [adding, setAdding] = useState(false);

  // Review state
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [reviewMsg, setReviewMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadProduct = async () => {
    if (!slug) return;
    setLoading(true);
    try {
      const res = await apiRequest<ProductDetail>(`/api/products/${slug}`);
      setProduct(res.data);
      if (res.data.variants.length > 0 && !selectedSkuId) {
        setSelectedSkuId(res.data.variants[0].id);
      }
      const skuIds = res.data.variants.map((v) => v.id);
      if (skuIds.length > 0) {
        const invRes = await apiRequest<Record<string, { availableQty: number; reservedQty: number }>>(
          '/api/inventory/batch',
          { method: 'POST', body: { skuIds } }
        ).catch(() => ({ data: {} }));
        setStockMap(invRes.data);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProduct();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  if (loading) {
    return <div className="mx-auto max-w-7xl px-4 py-16 text-center text-slate-500">Đang tải thông tin sản phẩm...</div>;
  }
  if (!product) {
    return <div className="mx-auto max-w-7xl px-4 py-16 text-center text-slate-500">Không tìm thấy sản phẩm.</div>;
  }

  const activeVariant = product.variants.find((v) => v.id === selectedSkuId) || product.variants[0];
  const activeStock = activeVariant ? stockMap[activeVariant.id]?.availableQty ?? 0 : 0;

  const handleAddToCart = async (goCheckout = false) => {
    if (!user) {
      navigate('/login');
      return;
    }
    if (!activeVariant) return;
    setAdding(true);
    setFeedback(null);
    try {
      await apiRequest('/api/cart/items', {
        method: 'POST',
        body: { skuId: activeVariant.id, quantity },
      });
      await refreshCartCount();
      if (goCheckout) {
        navigate('/cart');
      } else {
        setFeedback({ type: 'ok', text: `Đã thêm ${quantity} × ${product.name} (${activeVariant.variantName}) vào giỏ hàng.` });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setAdding(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewMsg(null);
    try {
      await apiRequest(`/api/products/${product.id}/reviews`, {
        method: 'POST',
        body: { rating, comment },
      });
      setComment('');
      setReviewMsg({ type: 'ok', text: 'Gửi đánh giá thành công! (Đã xác minh lịch sử mua từ Order Service)' });
      await loadProduct();
    } catch (err) {
      setReviewMsg({ type: 'err', text: (err as Error).message });
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-indigo-600">
        <ArrowLeft className="h-4 w-4" /> Quay lại danh sách sản phẩm
      </Link>

      <div className="mt-6 grid grid-cols-1 gap-10 lg:grid-cols-2">
        <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
          <img
            src={product.thumbnailUrl}
            alt={product.name}
            onError={(e) => {
              e.currentTarget.onerror = null;
              e.currentTarget.src = 'https://images.unsplash.com/photo-1592750475338-74b7b21085ab?auto=format&fit=crop&w=900&q=80';
            }}
            className="aspect-[4/3] w-full rounded-2xl object-cover"
          />
        </div>

        <div className="flex flex-col">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-600">
            <span>{product.brand}</span>
            <span>•</span>
            <span>{product.category.name}</span>
          </div>
          <h1 className="mt-2 text-3xl font-extrabold text-slate-900">{product.name}</h1>
          <p className="mt-2 text-sm text-slate-600">{product.shortDescription}</p>

          {activeVariant && (
            <div className="mt-5 flex items-baseline gap-3">
              <span className="text-3xl font-extrabold text-indigo-600">{formatVnd(activeVariant.price)}</span>
              {activeVariant.compareAtPrice && (
                <span className="text-base text-slate-400 line-through">
                  {formatVnd(activeVariant.compareAtPrice)}
                </span>
              )}
            </div>
          )}

          {/* Variants */}
          <div className="mt-6">
            <div className="text-sm font-semibold text-slate-800">Chọn phiên bản / SKU:</div>
            <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {product.variants.map((v) => {
                const vStock = stockMap[v.id]?.availableQty ?? 0;
                const isSelected = v.id === activeVariant?.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setSelectedSkuId(v.id);
                      setQuantity(1);
                    }}
                    className={`rounded-xl border p-3 text-left transition ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-100'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="text-sm font-semibold text-slate-900">{v.variantName}</div>
                    <div className="mt-1 flex items-center justify-between text-xs">
                      <span className="font-bold text-indigo-700">{formatVnd(v.price)}</span>
                      <span className={vStock > 0 ? 'text-emerald-600' : 'text-rose-600'}>
                        {vStock > 0 ? `Còn ${vStock}` : 'Hết hàng'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Stock & Quantity */}
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <div className="flex items-center rounded-xl border border-slate-200 bg-white">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                className="px-3.5 py-2 text-lg font-bold text-slate-600 hover:bg-slate-100"
              >
                -
              </button>
              <span className="w-12 text-center text-sm font-bold">{quantity}</span>
              <button
                type="button"
                onClick={() => setQuantity((q) => q + 1)}
                className="px-3.5 py-2 text-lg font-bold text-slate-600 hover:bg-slate-100"
              >
                +
              </button>
            </div>
            <div className="flex items-center gap-1.5 text-sm text-slate-600">
              <PackageCheck className="h-4 w-4 text-emerald-600" />
              Tồn kho thực tế (Inventory Service):{' '}
              <strong className={activeStock <= 5 ? 'text-amber-600' : 'text-emerald-700'}>{activeStock} sản phẩm</strong>
            </div>
          </div>

          {feedback && (
            <div
              className={`mt-4 flex items-center gap-2 rounded-xl px-4 py-3 text-sm ${
                feedback.type === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'
              }`}
            >
              {feedback.type === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
              {feedback.text}
            </div>
          )}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              disabled={adding || activeStock === 0}
              onClick={() => handleAddToCart(false)}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl border-2 border-indigo-600 bg-white px-5 py-3 text-sm font-bold text-indigo-600 transition hover:bg-indigo-50 disabled:opacity-50"
            >
              <ShoppingCart className="h-4 w-4" />
              Thêm vào giỏ hàng
            </button>
            <button
              type="button"
              disabled={adding || activeStock === 0}
              onClick={() => handleAddToCart(true)}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
            >
              Mua ngay
            </button>
          </div>

          {/* Specs */}
          {product.specs && Object.keys(product.specs).length > 0 && (
            <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">Thông số kỹ thuật</h2>
              <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {Object.entries(product.specs).map(([k, v]) => (
                  <div key={k} className="rounded-xl bg-slate-50 p-3">
                    <dt className="text-xs font-medium capitalize text-slate-500">{k}</dt>
                    <dd className="mt-0.5 text-sm font-semibold text-slate-900">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      </div>

      {/* Description & Reviews */}
      <div className="mt-12 grid grid-cols-1 gap-8 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-1">
          <h2 className="text-lg font-bold text-slate-900">Mô tả chi tiết</h2>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">{product.description}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900">Đánh giá sản phẩm ({product.reviewCount})</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-3 py-1 text-sm font-bold text-amber-600">
              <Star className="h-4 w-4 fill-amber-400" /> {product.avgRating} / 5
            </span>
          </div>

          {user && (
            <form onSubmit={handleSubmitReview} className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center gap-3">
                <span className="text-sm font-semibold text-slate-700">Chấm điểm:</span>
                {[1, 2, 3, 4, 5].map((s) => (
                  <button key={s} type="button" onClick={() => setRating(s)} className="focus:outline-none">
                    <Star className={`h-5 w-5 ${s <= rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
                  </button>
                ))}
              </div>
              <textarea
                rows={2}
                required
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Chia sẻ trải nghiệm sử dụng (hệ thống tự xác minh bạn đã mua sản phẩm từ Order Service)..."
                className="mt-3 w-full rounded-xl border border-slate-200 bg-white p-3 text-sm outline-none focus:border-indigo-500"
              />
              {reviewMsg && (
                <p className={`mt-2 text-xs font-medium ${reviewMsg.type === 'ok' ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {reviewMsg.text}
                </p>
              )}
              <button
                type="submit"
                className="mt-3 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-600"
              >
                Gửi đánh giá
              </button>
            </form>
          )}

          <div className="mt-5 space-y-4">
            {product.reviews.length === 0 ? (
              <p className="text-sm text-slate-500">Chưa có đánh giá nào cho sản phẩm này.</p>
            ) : (
              product.reviews.map((rev) => (
                <div key={rev.id} className="border-b border-slate-100 pb-4 last:border-none">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{rev.userName}</span>
                      {rev.verifiedPurchase && (
                        <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                          Đã mua hàng
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-slate-400">{formatDateTime(rev.createdAt)}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-0.5">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star
                        key={s}
                        className={`h-3.5 w-3.5 ${s <= rev.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-200'}`}
                      />
                    ))}
                  </div>
                  <p className="mt-2 text-sm text-slate-600">{rev.comment}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
