import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { asyncHandler, notFound } from '../lib/errors';
import { authenticate, AuthedRequest, requirePermission, auditCtx } from '../middleware/auth';
import { audit } from '../lib/audit';
import { stockLevels } from '../services/stock';

export const catalogRouter = Router();
catalogRouter.use(authenticate);

const productSchema = z.object({
  sku: z.string().min(1),
  barcode: z.string().optional().nullable(),
  nameEn: z.string().min(1),
  nameAr: z.string().optional().nullable(),
  activeIngredient: z.string().optional().nullable(),
  drugClass: z.string().optional().nullable(),
  form: z.string().optional().nullable(),
  strength: z.string().optional().nullable(),
  unitsPerPack: z.number().int().positive().default(1),
  unitLabel: z.string().default('unit'),
  isPrescription: z.boolean().default(false),
  isControlled: z.boolean().default(false),
  controlledSchedule: z.string().optional().nullable(),
  taxRatePct: z.number().min(0).max(100).optional().nullable(),
  costMinor: z.number().int().min(0).default(0),
  priceMinor: z.number().int().min(0).default(0),
  minStockLevel: z.number().int().min(0).default(0),
  reorderQty: z.number().int().min(0).default(0),
  categoryId: z.string().optional().nullable(),
  isActive: z.boolean().default(true),
});

catalogRouter.get('/products', requirePermission('catalog.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const q = z.object({
    search: z.string().optional(), barcode: z.string().optional(), categoryId: z.string().optional(),
    page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25),
    lowStock: z.coerce.boolean().optional(), includeInactive: z.coerce.boolean().optional(),
  }).parse(req.query);
  const where: any = { branchId: req.user!.branchId ?? null };
  if (!q.includeInactive) where.isActive = true;
  if (q.categoryId) where.categoryId = q.categoryId;
  if (q.barcode) where.barcode = q.barcode;
  if (q.search) {
    where.OR = [
      { nameEn: { contains: q.search, mode: 'insensitive' } },
      { nameAr: { contains: q.search } },
      { activeIngredient: { contains: q.search, mode: 'insensitive' } },
      { sku: { contains: q.search, mode: 'insensitive' } },
      { barcode: { contains: q.search } },
    ];
  }
  const [total, rows] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where, orderBy: { nameEn: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      include: { category: true },
    }),
  ]);
  const levels = await stockLevels(req.user!.branchId ?? '', rows.map((r) => r.id));
  let items = rows.map((p) => ({ ...p, stock: levels.get(p.id)?.onHand ?? 0, expiredStock: levels.get(p.id)?.expired ?? 0 }));
  if (q.lowStock) items = items.filter((p) => p.stock <= p.minStockLevel);
  res.json({ total, page: q.page, pageSize: q.pageSize, items });
}));

catalogRouter.get('/products/barcode/:code', requirePermission('catalog.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const product = await prisma.product.findFirst({
    where: { branchId: req.user!.branchId ?? null, OR: [{ barcode: req.params.code }, { sku: req.params.code }] },
  });
  if (!product) throw notFound('No product matches that barcode');
  const levels = await stockLevels(req.user!.branchId ?? '', [product.id]);
  res.json({ ...product, stock: levels.get(product.id)?.onHand ?? 0, expiredStock: levels.get(product.id)?.expired ?? 0 });
}));

catalogRouter.get('/products/:id', requirePermission('catalog.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const product = await prisma.product.findUnique({ where: { id: req.params.id }, include: { category: true } });
  if (!product) throw notFound('Product not found');
  const batches = await prisma.batch.findMany({
    where: { productId: product.id, branchId: req.user!.branchId ?? '' },
    orderBy: { expiryDate: 'asc' },
  });
  res.json({ ...product, batches });
}));

catalogRouter.post('/products', requirePermission('catalog.write'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = productSchema.parse(req.body);
  const product = await prisma.product.create({ data: { ...body, branchId: req.user!.branchId ?? null } });
  await audit(auditCtx(req), { action: 'product.create', entityType: 'Product', entityId: product.id, after: product });
  res.status(201).json(product);
}));

catalogRouter.patch('/products/:id', requirePermission('catalog.write'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = productSchema.partial().parse(req.body);
  const before = await prisma.product.findUnique({ where: { id: req.params.id } });
  if (!before) throw notFound('Product not found');
  const product = await prisma.product.update({ where: { id: before.id }, data: body });
  await audit(auditCtx(req), {
    action: before.priceMinor !== product.priceMinor || before.costMinor !== product.costMinor ? 'product.price_change' : 'product.update',
    entityType: 'Product', entityId: product.id,
    before: { priceMinor: before.priceMinor, costMinor: before.costMinor, taxRatePct: before.taxRatePct },
    after: { priceMinor: product.priceMinor, costMinor: product.costMinor, taxRatePct: product.taxRatePct },
  });
  res.json(product);
}));

catalogRouter.delete('/products/:id', requirePermission('catalog.write'), asyncHandler(async (req: AuthedRequest, res) => {
  const product = await prisma.product.update({ where: { id: req.params.id }, data: { isActive: false } });
  await audit(auditCtx(req), { action: 'product.deactivate', entityType: 'Product', entityId: product.id });
  res.json({ ok: true });
}));

// ---- Categories ----
catalogRouter.get('/categories', requirePermission('catalog.read'), asyncHandler(async (_req, res) => {
  res.json(await prisma.category.findMany({ orderBy: { nameEn: 'asc' } }));
}));

catalogRouter.post('/categories', requirePermission('catalog.write'), asyncHandler(async (req, res) => {
  const body = z.object({ nameEn: z.string().min(1), nameAr: z.string().optional().nullable(), parentId: z.string().optional().nullable() }).parse(req.body);
  res.status(201).json(await prisma.category.create({ data: body }));
}));
