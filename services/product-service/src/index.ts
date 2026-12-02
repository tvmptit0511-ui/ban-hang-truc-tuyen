import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import {
  AppError,
  asyncHandler,
  callService,
  correlationMiddleware,
  createErrorHandler,
  extractUserMiddleware,
  getMysqlConfig,
  initMysqlPool,
  internalAuthMiddleware,
  requireAuth,
  requireRole,
  safeParseJson,
  sendCreated,
  sendSuccess,
  withTransaction,
  type Pool,
  type ResultSetHeader,
  type RowDataPacket,
} from '@technova/shared';
import { initProductDb } from './db';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const SERVICE_NAME = 'product-service';
const PORT = Number(process.env.PRODUCT_SERVICE_PORT || 4002);
const INVENTORY_SERVICE_URL = process.env.INVENTORY_SERVICE_URL || 'http://localhost:4003';
const ORDER_SERVICE_URL = process.env.ORDER_SERVICE_URL || 'http://localhost:4004';

let pool: Pool;
const app = express();

app.use(express.json({ limit: '2mb' }));
app.use(correlationMiddleware);
app.use(extractUserMiddleware);

function slugify(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

app.get(
  '/health',
  asyncHandler(async (_req, res) => {
    await pool.query('SELECT 1');
    sendSuccess(res, { service: SERVICE_NAME, status: 'UP', database: 'CONNECTED (MySQL)' }, 200, SERVICE_NAME);
  })
);

app.get(
  '/api/categories',
  asyncHandler(async (_req, res) => {
    const [rows] = await pool.query<RowDataPacket[]>(`
      SELECT c.id, c.name, c.slug, c.description, c.is_active,
             SUM(CASE WHEN p.id IS NOT NULL AND p.is_active = 1 THEN 1 ELSE 0 END) AS product_count
      FROM categories c
      LEFT JOIN products p ON p.category_id = c.id
      WHERE c.is_active = 1
      GROUP BY c.id, c.name, c.slug, c.description, c.is_active
      ORDER BY c.name ASC
    `);
    sendSuccess(
      res,
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        description: r.description,
        isActive: Boolean(r.is_active),
        productCount: Number(r.product_count || 0),
      })),
      200,
      SERVICE_NAME
    );
  })
);

app.get(
  '/api/products',
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const brand = typeof req.query.brand === 'string' ? req.query.brand.trim() : '';
    const minPrice = req.query.minPrice ? Number(req.query.minPrice) : null;
    const maxPrice = req.query.maxPrice ? Number(req.query.maxPrice) : null;
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'newest';
    const includeInactive =
      req.query.includeInactive === 'true' && (req.user?.role === 'ADMIN' || req.user?.role === 'STAFF');
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(50, Math.max(1, Number(req.query.limit || 12)));
    const offset = (page - 1) * limit;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (!includeInactive) conditions.push('p.is_active = 1');
    if (search) {
      const like = `%${search}%`;
      conditions.push('(p.name LIKE ? OR p.brand LIKE ? OR p.short_description LIKE ?)');
      params.push(like, like, like);
    }
    if (category) {
      conditions.push('(c.slug = ? OR c.id = ?)');
      params.push(category, category);
    }
    if (brand) {
      conditions.push('LOWER(p.brand) = LOWER(?)');
      params.push(brand);
    }
    if (minPrice !== null && !Number.isNaN(minPrice)) {
      conditions.push('EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1 AND pv.price >= ?)');
      params.push(minPrice);
    }
    if (maxPrice !== null && !Number.isNaN(maxPrice)) {
      conditions.push('EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1 AND pv.price <= ?)');
      params.push(maxPrice);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    let orderClause = 'p.created_at DESC';
    if (sort === 'price_asc') orderClause = 'min_price ASC';
    if (sort === 'price_desc') orderClause = 'min_price DESC';
    if (sort === 'name_asc') orderClause = 'p.name ASC';

    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM products p JOIN categories c ON c.id = p.category_id ${whereClause}`,
      params
    );
    const total = Number(countRows[0].total || 0);

    const [listRows] = await pool.query<RowDataPacket[]>(
      `SELECT p.id, p.name, p.slug, p.brand, p.short_description, p.thumbnail_url, p.is_active, p.created_at,
              c.id AS category_id, c.name AS category_name, c.slug AS category_slug,
              (SELECT MIN(price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) AS min_price,
              (SELECT MAX(price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) AS max_price,
              (SELECT COALESCE(ROUND(AVG(rating), 1), 0) FROM product_reviews pr WHERE pr.product_id = p.id) AS avg_rating,
              (SELECT COUNT(*) FROM product_reviews pr WHERE pr.product_id = p.id) AS review_count
       FROM products p
       JOIN categories c ON c.id = p.category_id
       ${whereClause}
       ORDER BY ${orderClause}
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    const productIds = listRows.map((r) => r.id as string);
    const variantsByProduct = new Map<string, unknown[]>();
    if (productIds.length > 0) {
      const ph = productIds.map(() => '?').join(',');
      const [varRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, product_id, sku_code, variant_name, color, storage, price, compare_at_price, image_url, is_active
         FROM product_variants WHERE product_id IN (${ph}) AND is_active = 1 ORDER BY price ASC`,
        productIds
      );
      for (const v of varRows) {
        const arr = variantsByProduct.get(v.product_id) || [];
        arr.push({
          id: v.id,
          skuCode: v.sku_code,
          variantName: v.variant_name,
          color: v.color,
          storage: v.storage,
          price: Number(v.price),
          compareAtPrice: v.compare_at_price ? Number(v.compare_at_price) : null,
          imageUrl: v.image_url,
        });
        variantsByProduct.set(v.product_id, arr);
      }
    }

    const items = listRows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      brand: r.brand,
      shortDescription: r.short_description,
      thumbnailUrl: r.thumbnail_url,
      isActive: Boolean(r.is_active),
      category: { id: r.category_id, name: r.category_name, slug: r.category_slug },
      minPrice: Number(r.min_price || 0),
      maxPrice: Number(r.max_price || 0),
      avgRating: Number(r.avg_rating || 0),
      reviewCount: Number(r.review_count || 0),
      variants: variantsByProduct.get(r.id) || [],
      createdAt: r.created_at,
    }));

    sendSuccess(res, items, 200, SERVICE_NAME, {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    });
  })
);

app.get(
  '/api/products/:idOrSlug',
  asyncHandler(async (req, res) => {
    const key = String(req.params.idOrSlug);
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
    const [prodRows] = await pool.query<RowDataPacket[]>(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE ${isUuid ? 'p.id = ?' : 'p.slug = ?'}`,
      [key]
    );
    if (prodRows.length === 0) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.');
    }
    const p = prodRows[0];

    const [[variantsRows], [reviewsRows]] = await Promise.all([
      pool.query<RowDataPacket[]>(
        `SELECT id, sku_code, variant_name, color, storage, price, compare_at_price, image_url, is_active
         FROM product_variants WHERE product_id = ? ORDER BY price ASC`,
        [p.id]
      ),
      pool.query<RowDataPacket[]>(
        `SELECT id, user_id, user_name, rating, comment, verified_purchase, created_at
         FROM product_reviews WHERE product_id = ? ORDER BY created_at DESC`,
        [p.id]
      ),
    ]);

    const ratings = reviewsRows.map((r) => Number(r.rating));
    const avgRating = ratings.length > 0 ? Number((ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1)) : 0;

    sendSuccess(
      res,
      {
        id: p.id,
        name: p.name,
        slug: p.slug,
        brand: p.brand,
        shortDescription: p.short_description,
        description: p.description,
        thumbnailUrl: p.thumbnail_url,
        specs: safeParseJson<Record<string, string>>(p.specs, {}),
        isActive: Boolean(p.is_active),
        category: { id: p.category_id, name: p.category_name, slug: p.category_slug },
        avgRating,
        reviewCount: reviewsRows.length,
        variants: variantsRows.map((v) => ({
          id: v.id,
          skuCode: v.sku_code,
          variantName: v.variant_name,
          color: v.color,
          storage: v.storage,
          price: Number(v.price),
          compareAtPrice: v.compare_at_price ? Number(v.compare_at_price) : null,
          imageUrl: v.image_url,
          isActive: Boolean(v.is_active),
        })),
        reviews: reviewsRows.map((r) => ({
          id: r.id,
          userId: r.user_id,
          userName: r.user_name,
          rating: Number(r.rating),
          comment: r.comment,
          verifiedPurchase: Boolean(r.verified_purchase),
          createdAt: r.created_at,
        })),
      },
      200,
      SERVICE_NAME
    );
  })
);

app.post(
  '/api/products/:id/reviews',
  requireAuth,
  asyncHandler(async (req, res) => {
    const productId = String(req.params.id);
    const { rating, comment } = req.body as { rating?: number; comment?: string };
    if (!rating || rating < 1 || rating > 5 || !comment || comment.trim().length < 5) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Đánh giá cần số sao từ 1-5 và nhận xét ít nhất 5 ký tự.');
    }

    const [exists] = await pool.query<RowDataPacket[]>('SELECT id FROM products WHERE id = ?', [productId]);
    if (exists.length === 0) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.');
    }

    let verifiedPurchase = false;
    try {
      const verify = await callService<{ purchased: boolean }>(
        ORDER_SERVICE_URL,
        `/internal/orders/verify-purchase?userId=${encodeURIComponent(req.user!.id)}&productId=${encodeURIComponent(productId)}`,
        { traceId: req.traceId }
      );
      verifiedPurchase = Boolean(verify.purchased);
    } catch {
      throw new AppError(503, 'ORDER_VERIFY_UNAVAILABLE', 'Không thể xác minh lịch sử mua hàng từ Order Service.');
    }

    if (!verifiedPurchase && req.user!.role === 'CUSTOMER') {
      throw new AppError(403, 'PURCHASE_REQUIRED', 'Chỉ khách hàng đã mua sản phẩm này mới có thể gửi đánh giá.');
    }

    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO product_reviews (id, product_id, user_id, user_name, rating, comment, verified_purchase)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE rating = VALUES(rating), comment = VALUES(comment), created_at = CURRENT_TIMESTAMP`,
      [id, productId, req.user!.id, req.user!.fullName || req.user!.email, rating, comment.trim(), verifiedPurchase ? 1 : 0]
    );
    sendCreated(
      res,
      {
        id,
        userId: req.user!.id,
        userName: req.user!.fullName || req.user!.email,
        rating,
        comment: comment.trim(),
        verifiedPurchase,
      },
      SERVICE_NAME
    );
  })
);

app.post(
  '/api/admin/categories',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const { name, description } = req.body as { name?: string; description?: string };
    if (!name || name.trim().length < 2) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Tên danh mục không hợp lệ.');
    }
    const id = crypto.randomUUID();
    const slug = slugify(name);
    await pool.query('INSERT INTO categories (id, name, slug, description) VALUES (?, ?, ?, ?)', [
      id,
      name.trim(),
      slug,
      description?.trim() || null,
    ]);
    sendCreated(res, { id, name: name.trim(), slug, description: description?.trim() || null, isActive: true }, SERVICE_NAME);
  })
);

app.put(
  '/api/admin/categories/:id',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const { name, description, isActive } = req.body as { name?: string; description?: string; isActive?: boolean };
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE categories
       SET name = COALESCE(?, name),
           slug = COALESCE(?, slug),
           description = COALESCE(?, description),
           is_active = COALESCE(?, is_active)
       WHERE id = ?`,
      [name?.trim() || null, name ? slugify(name) : null, description ?? null, isActive !== undefined ? (isActive ? 1 : 0) : null, req.params.id]
    );
    if (result.affectedRows === 0) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy danh mục.');
    }
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM categories WHERE id = ?', [req.params.id]);
    sendSuccess(res, rows[0], 200, SERVICE_NAME);
  })
);

app.delete(
  '/api/admin/categories/:id',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const [inUse] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM products WHERE category_id = ?', [req.params.id]);
    if (Number(inUse[0].cnt) > 0) {
      throw new AppError(409, 'CATEGORY_IN_USE', 'Không thể xóa danh mục đang chứa sản phẩm.');
    }
    const [deleted] = await pool.query<ResultSetHeader>('DELETE FROM categories WHERE id = ?', [req.params.id]);
    if (deleted.affectedRows === 0) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy danh mục.');
    }
    sendSuccess(res, { deletedId: req.params.id }, 200, SERVICE_NAME);
  })
);

app.post(
  '/api/admin/products',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const { categoryId, name, brand, shortDescription, description, thumbnailUrl, specs, variants } = req.body as {
      categoryId?: string;
      name?: string;
      brand?: string;
      shortDescription?: string;
      description?: string;
      thumbnailUrl?: string;
      specs?: Record<string, string>;
      variants?: Array<{
        skuCode: string;
        variantName: string;
        color?: string;
        storage?: string;
        price: number;
        compareAtPrice?: number;
        initialStock?: number;
      }>;
    };

    if (!categoryId || !name || !brand || !variants || variants.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Cần cung cấp danh mục, tên sản phẩm, thương hiệu và ít nhất 1 biến thể SKU.');
    }

    const productId = crypto.randomUUID();
    const slug = `${slugify(name)}-${Date.now().toString().slice(-4)}`;
    const createdVariants: Array<{ id: string; skuCode: string; variantName: string; price: number; initialStock: number }> = [];

    await withTransaction(pool, async (conn) => {
      await conn.query(
        `INSERT INTO products (id, category_id, name, slug, brand, short_description, description, thumbnail_url, specs)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          productId,
          categoryId,
          name.trim(),
          slug,
          brand.trim(),
          shortDescription?.trim() || '',
          description?.trim() || '',
          thumbnailUrl?.trim() || 'https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=900&q=80',
          JSON.stringify(specs || {}),
        ]
      );

      for (const v of variants) {
        const variantId = crypto.randomUUID();
        const skuCode = v.skuCode.trim().toUpperCase();
        const price = Math.round(Number(v.price));
        await conn.query(
          `INSERT INTO product_variants (id, product_id, sku_code, variant_name, color, storage, price, compare_at_price)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            variantId,
            productId,
            skuCode,
            v.variantName.trim(),
            v.color?.trim() || null,
            v.storage?.trim() || null,
            price,
            v.compareAtPrice ? Math.round(Number(v.compareAtPrice)) : null,
          ]
        );
        createdVariants.push({ id: variantId, skuCode, variantName: v.variantName.trim(), price, initialStock: Number(v.initialStock ?? 10) });
      }
    });

    for (const v of createdVariants) {
      try {
        await callService(INVENTORY_SERVICE_URL, '/internal/inventory/init-sku', {
          method: 'POST',
          traceId: req.traceId,
          body: {
            skuId: v.id,
            skuCode: v.skuCode,
            productName: `${name.trim()} (${v.variantName})`,
            availableQty: v.initialStock,
          },
        });
      } catch (err) {
        console.warn(`[product-service] Could not auto-init inventory for SKU ${v.skuCode}:`, (err as Error).message);
      }
    }

    sendCreated(res, { id: productId, name: name.trim(), slug, variants: createdVariants }, SERVICE_NAME);
  })
);

app.put(
  '/api/admin/products/:id',
  requireRole('ADMIN', 'STAFF'),
  asyncHandler(async (req, res) => {
    const { name, brand, categoryId, shortDescription, description, thumbnailUrl, isActive } = req.body as {
      name?: string;
      brand?: string;
      categoryId?: string;
      shortDescription?: string;
      description?: string;
      thumbnailUrl?: string;
      isActive?: boolean;
    };
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE products
       SET name = COALESCE(?, name),
           brand = COALESCE(?, brand),
           category_id = COALESCE(?, category_id),
           short_description = COALESCE(?, short_description),
           description = COALESCE(?, description),
           thumbnail_url = COALESCE(?, thumbnail_url),
           is_active = COALESCE(?, is_active)
       WHERE id = ?`,
      [name ?? null, brand ?? null, categoryId ?? null, shortDescription ?? null, description ?? null, thumbnailUrl ?? null, isActive !== undefined ? (isActive ? 1 : 0) : null, req.params.id]
    );
    if (result.affectedRows === 0) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.');
    }
    const [rows] = await pool.query<RowDataPacket[]>('SELECT id, name, slug, brand, is_active FROM products WHERE id = ?', [req.params.id]);
    sendSuccess(res, rows[0], 200, SERVICE_NAME);
  })
);

app.delete(
  '/api/admin/products/:id',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const [result] = await pool.query<ResultSetHeader>('UPDATE products SET is_active = 0 WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.');
    }
    sendSuccess(res, { archivedId: req.params.id }, 200, SERVICE_NAME);
  })
);

app.post(
  '/internal/products/validate-items',
  internalAuthMiddleware,
  asyncHandler(async (req, res) => {
    const { items } = req.body as { items?: Array<{ skuId: string; quantity: number }> };
    if (!Array.isArray(items) || items.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Danh sách sản phẩm kiểm tra không được rỗng.');
    }

    const skuIds = items.map((i) => i.skuId);
    const ph = skuIds.map(() => '?').join(',');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT pv.id AS sku_id, pv.sku_code, pv.variant_name, pv.price, pv.is_active AS variant_active,
              p.id AS product_id, p.name AS product_name, p.slug, p.thumbnail_url, p.is_active AS product_active
       FROM product_variants pv
       JOIN products p ON p.id = pv.product_id
       WHERE pv.id IN (${ph})`,
      skuIds
    );

    const byId = new Map(rows.map((r) => [r.sku_id, r]));
    const validated = items.map((item) => {
      const row = byId.get(item.skuId);
      if (!row || !row.variant_active || !row.product_active) {
        throw new AppError(404, 'SKU_NOT_AVAILABLE', `Sản phẩm/biến thể (${item.skuId}) không tồn tại hoặc đã ngừng kinh doanh.`);
      }
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new AppError(400, 'INVALID_QUANTITY', `Số lượng đặt cho ${row.product_name} không hợp lệ.`);
      }
      return {
        productId: row.product_id,
        skuId: row.sku_id,
        skuCode: row.sku_code,
        productName: row.product_name,
        variantName: row.variant_name,
        thumbnailUrl: row.thumbnail_url,
        unitPrice: Number(row.price),
        quantity: item.quantity,
        lineTotal: Number(row.price) * item.quantity,
      };
    });

    sendSuccess(res, { items: validated }, 200, SERVICE_NAME);
  })
);

app.use(createErrorHandler(SERVICE_NAME));

async function bootstrap() {
  pool = await initMysqlPool(getMysqlConfig('product_db'), SERVICE_NAME);
  await initProductDb(pool);
  app.listen(PORT, () => {
    console.log(`[${SERVICE_NAME}] Listening on http://localhost:${PORT} (MySQL: product_db)`);
  });
}

bootstrap().catch((err) => {
  console.error(`[${SERVICE_NAME}] Fatal startup error:`, err);
  process.exit(1);
});
