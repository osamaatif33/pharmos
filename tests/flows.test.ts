import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app';
import { prisma } from '../src/db';

const app = createApp();
const api = () => request(app);

const state: Record<string, any> = {};

const TABLES = ['Notification', 'SafetyOverride', 'ControlledRegisterEntry', 'Delivery', 'CashSession', 'HeldCart', 'SaleReturnItem', 'SaleReturn', 'Payment', 'SaleItemBatch', 'SaleItem', 'Sale', 'PrescriptionEvent', 'PrescriptionItem', 'Prescription', 'Doctor', 'LoyaltyTransaction', 'PatientChronicMed', 'PatientAllergy', 'Patient', 'SupplierReturn', 'SupplierPayment', 'GoodsReceiptItem', 'GoodsReceipt', 'PurchaseOrderItem', 'PurchaseOrder', 'Supplier', 'StockCountLine', 'StockCount', 'StockMovement', 'Batch', 'Product', 'Category', 'InsuranceProvider', 'InteractionRule', 'AllergyClassRule', 'MaxDoseRule', 'AuditLog', 'RefreshToken', 'User', 'Setting', 'CountryProfile', 'Branch'];

beforeAll(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${TABLES.map((t) => `"${t}"`).join(', ')} CASCADE`);
  const branch = await prisma.branch.create({ data: { code: 'T', name: 'Test Pharmacy', timezone: 'UTC' } });
  state.branchId = branch.id;
  const pw = await bcrypt.hash('Passw0rd!', 10);
  state.owner = await prisma.user.create({ data: { email: 'owner@test.local', fullName: 'Owner', role: 'OWNER', passwordHash: pw, branchId: branch.id } });
  state.pharmacist = await prisma.user.create({ data: { email: 'pharm@test.local', fullName: 'Pharmacist', role: 'PHARMACIST', passwordHash: pw, branchId: branch.id } });
  state.cashier = await prisma.user.create({ data: { email: 'cash@test.local', fullName: 'Cashier', role: 'CASHIER', passwordHash: pw, branchId: branch.id } });
  await prisma.setting.create({ data: { key: 'config', branchId: null, value: { taxRatePct: 14, taxInclusive: false, currency: 'EGP', currencyExponent: 2, currencySymbol: 'E£', safety: { enabled: true, blockOnWarnings: true, requirePharmacistOverride: true, maxDoseCheck: false, duplicateTherapyCheck: true }, controlled: { enabled: true, requirePatientId: true, requireRxNumber: true, pharmacistOnly: true }, loyalty: { enabled: true, pointsPerCurrencyUnit: 1 } } as any } });

  state.para = await prisma.product.create({ data: { branchId: branch.id, sku: 'PARA', nameEn: 'Paracetamol 500', activeIngredient: 'paracetamol', drugClass: 'analgesic', priceMinor: 1000, costMinor: 600, minStockLevel: 5, taxRatePct: 14 } });
  state.amox = await prisma.product.create({ data: { branchId: branch.id, sku: 'AMOX', nameEn: 'Amoxicillin 500', activeIngredient: 'amoxicillin', drugClass: 'penicillin', priceMinor: 5000, costMinor: 3000, isPrescription: true, taxRatePct: 14 } });
  state.tram = await prisma.product.create({ data: { branchId: branch.id, sku: 'TRAM', nameEn: 'Tramadol 50', activeIngredient: 'tramadol', drugClass: 'opioid', priceMinor: 6000, costMinor: 4000, isPrescription: true, isControlled: true, controlledSchedule: 'IV', taxRatePct: 14 } });

  state.batchPara = await prisma.batch.create({ data: { branchId: branch.id, productId: state.para.id, batchNo: 'P1', expiryDate: new Date(Date.now() + 90 * 86400000), qtyOnHand: 100, costMinor: 600 } });
  await prisma.batch.create({ data: { branchId: branch.id, productId: state.para.id, batchNo: 'P2', expiryDate: new Date(Date.now() + 20 * 86400000), qtyOnHand: 10, costMinor: 600 } });
  await prisma.batch.create({ data: { branchId: branch.id, productId: state.para.id, batchNo: 'P0-EXPIRED', expiryDate: new Date(Date.now() - 5 * 86400000), qtyOnHand: 50, costMinor: 600 } });
  await prisma.batch.create({ data: { branchId: branch.id, productId: state.amox.id, batchNo: 'A1', expiryDate: new Date(Date.now() + 60 * 86400000), qtyOnHand: 50, costMinor: 3000 } });
  await prisma.batch.create({ data: { branchId: branch.id, productId: state.tram.id, batchNo: 'T1', expiryDate: new Date(Date.now() + 60 * 86400000), qtyOnHand: 40, costMinor: 4000 } });

  await prisma.allergyClassRule.createMany({
    data: [
      { allergen: 'penicillin', matches: 'penicillin', matchType: 'class', severity: 'CONTRAINDICATED', description: 'Beta-lactam cross-reactivity' },
      { allergen: 'nsaid', matches: 'nsaid', matchType: 'class', severity: 'MAJOR', description: 'NSAID class allergy' },
    ],
  });
  await prisma.interactionRule.createMany({
    data: [{ ingredientA: 'warfarin', ingredientB: 'aspirin', severity: 'MAJOR', description: 'Bleeding risk' }],
  });

  state.patient = await prisma.patient.create({
    data: { branchId: branch.id, code: 'P-1', fullName: 'Allergic Patient', phone: '+201000000000', consentDataProcessing: true, allergies: { create: [{ substance: 'penicillin', severity: 'MAJOR' }] } },
  });

  const login = async (email: string) => {
    const res = await api().post('/api/v1/auth/login').send({ email, password: 'Passw0rd!' });
    expect(res.status).toBe(200);
    return res.body.accessToken as string;
  };
  state.ownerToken = await login('owner@test.local');
  state.pharmToken = await login('pharm@test.local');
  state.cashierToken = await login('cash@test.local');
});

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('auth & permissions', () => {
  it('rejects bad credentials', async () => {
    const res = await api().post('/api/v1/auth/login').send({ email: 'owner@test.local', password: 'nope' });
    expect(res.status).toBe(401);
  });

  it('rotates refresh tokens', async () => {
    const login = await api().post('/api/v1/auth/login').send({ email: 'cash@test.local', password: 'Passw0rd!' });
    const res = await api().post('/api/v1/auth/refresh').send({ refreshToken: login.body.refreshToken });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    const reuse = await api().post('/api/v1/auth/refresh').send({ refreshToken: login.body.refreshToken });
    expect(reuse.status).toBe(401);
  });

  it('blocks a cashier from changing settings', async () => {
    const res = await api().patch('/api/v1/settings/config').set(auth(state.cashierToken)).send({ taxRatePct: 0 });
    expect(res.status).toBe(403);
  });

  it('blocks unauthenticated access', async () => {
    expect((await api().get('/api/v1/catalog/products')).status).toBe(401);
  });
});

describe('sale flow', () => {
  it('deducts FEFO from the earliest unexpired batch and records movements', async () => {
    const res = await api().post('/api/v1/sales').set(auth(state.cashierToken)).send({
      items: [{ productId: state.para.id, qty: 15 }],
      payments: [{ method: 'CASH', amountMinor: 20000 }],
    });
    expect(res.status).toBe(201);
    const sale = res.body.sale;
    expect(sale.totalMinor).toBe(15 * 1000 + Math.round(15 * 1000 * 0.14));
    const after = await prisma.batch.findMany({ where: { productId: state.para.id }, orderBy: { expiryDate: 'asc' } });
    expect(after.find((b: any) => b.batchNo === 'P2')!.qtyOnHand).toBe(0);
    expect(after.find((b: any) => b.batchNo === 'P1')!.qtyOnHand).toBe(95);
    expect(after.find((b: any) => b.batchNo === 'P0-EXPIRED')!.qtyOnHand).toBe(50);
    const movements = await prisma.stockMovement.findMany({ where: { refId: sale.id } });
    expect(movements).toHaveLength(2);
    state.saleId = sale.id;
    state.saleItemId = sale.items[0].id;
  });

  it('refuses a sale that exceeds unexpired stock', async () => {
    const res = await api().post('/api/v1/sales').set(auth(state.cashierToken)).send({
      items: [{ productId: state.para.id, qty: 500 }],
      payments: [{ method: 'CASH', amountMinor: 999999 }],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/stock/i);
  });

  it('returns items, restocks and refunds', async () => {
    const res = await api().post(`/api/v1/sales/${state.saleId}/returns`).set(auth(state.cashierToken)).send({
      items: [{ saleItemId: state.saleItemId, qty: 5 }],
      reason: 'Customer changed mind',
    });
    expect(res.status).toBe(201);
    expect(res.body.refundMinor).toBeGreaterThan(0);
    // Returned units go back to the batch they were sold from (reverse FEFO).
    const p2 = await prisma.batch.findFirst({ where: { batchNo: 'P2' } });
    const p1 = await prisma.batch.findFirst({ where: { batchNo: 'P1' } });
    expect(p2!.qtyOnHand).toBe(5);
    expect(p1!.qtyOnHand + p2!.qtyOnHand).toBe(100);
  });

  it('prevents returning more than sold', async () => {
    const res = await api().post(`/api/v1/sales/${state.saleId}/returns`).set(auth(state.cashierToken)).send({
      items: [{ saleItemId: state.saleItemId, qty: 99 }],
      reason: 'too many',
    });
    expect(res.status).toBe(400);
  });
});

describe('prescription and clinical safety', () => {
  it('cannot sell a prescription-only item without a verified prescription', async () => {
    const res = await api().post('/api/v1/sales').set(auth(state.cashierToken)).send({
      items: [{ productId: state.amox.id, qty: 1 }],
      payments: [{ method: 'CASH', amountMinor: 99999 }],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/prescription/i);
  });

  it('captures, verifies and dispenses a prescription with a logged override', async () => {
    const created = await api().post('/api/v1/prescriptions').set(auth(state.cashierToken)).send({
      patientId: state.patient.id, doctor: { name: 'Dr. Test' },
      items: [{ productId: state.amox.id, prescribedQty: 21 }],
    });
    expect(created.status).toBe(201);
    const rxId = created.body.id;

    const blocked = await api().post('/api/v1/sales').set(auth(state.pharmToken)).send({
      items: [{ productId: state.amox.id, qty: 1 }], prescriptionId: rxId,
      payments: [{ method: 'CASH', amountMinor: 99999 }],
    });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error.message).toMatch(/verify/i);

    const verified = await api().post(`/api/v1/prescriptions/${rxId}/verify`).set(auth(state.pharmToken)).send({ note: 'checked' });
    expect(verified.status).toBe(200);

    const safety = await api().post('/api/v1/sales').set(auth(state.pharmToken)).send({
      items: [{ productId: state.amox.id, qty: 21 }], prescriptionId: rxId, patientId: state.patient.id,
      payments: [{ method: 'CASH', amountMinor: 999999 }],
    });
    expect(safety.status).toBe(409);
    expect(safety.body.error.code).toBe('SAFETY_WARNING');
    expect(safety.body.error.details.warnings[0].type).toBe('ALLERGY');

    const override = await api().post('/api/v1/sales').set(auth(state.pharmToken)).send({
      items: [{ productId: state.amox.id, qty: 21 }], prescriptionId: rxId, patientId: state.patient.id,
      payments: [{ method: 'CASH', amountMinor: 999999 }],
      overrides: [{ warningType: 'ALLERGY', warningCode: safety.body.error.details.warnings[0].code, message: 'allergy', reason: 'Prescriber confirmed benefit outweighs risk' }],
    });
    expect(override.status).toBe(201);
    expect(await prisma.safetyOverride.count()).toBe(1);
    const rx = await prisma.prescription.findUnique({ where: { id: rxId }, include: { items: true } });
    expect(rx!.status).toBe('DISPENSED');
    expect(rx!.items[0].dispensedQty).toBe(21);
  });

  it('does not let a cashier override a safety warning', async () => {
    const created = await api().post('/api/v1/prescriptions').set(auth(state.cashierToken)).send({
      patientId: state.patient.id, items: [{ productId: state.amox.id, prescribedQty: 5 }],
    });
    await api().post(`/api/v1/prescriptions/${created.body.id}/verify`).set(auth(state.pharmToken)).send({});
    const res = await api().post('/api/v1/sales').set(auth(state.cashierToken)).send({
      items: [{ productId: state.amox.id, qty: 1 }], prescriptionId: created.body.id, patientId: state.patient.id,
      payments: [{ method: 'CASH', amountMinor: 999999 }],
      overrides: [{ warningType: 'ALLERGY', warningCode: 'ALLERGY_DIRECT', message: 'x', reason: 'cashier says ok' }],
    });
    expect([403, 409]).toContain(res.status);
  });
});

describe('controlled substances', () => {
  it('blocks a cashier from dispensing a controlled drug', async () => {
    const rx = await prisma.prescription.create({
      data: {
        branchId: state.branchId, patientId: state.patient.id, rxNumber: 'RX-T-1', status: 'VERIFIED',
        items: { create: [{ productId: state.tram.id, prescribedQty: 10, isControlled: true }] },
      },
    });
    const res = await api().post('/api/v1/sales').set(auth(state.cashierToken)).send({
      items: [{ productId: state.tram.id, qty: 2 }], prescriptionId: rx.id, patientId: state.patient.id,
      payments: [{ method: 'CASH', amountMinor: 999999 }],
    });
    expect(res.status).toBe(403);
  });

  it('dispenses by a pharmacist and keeps a running register balance', async () => {
    const rx = await prisma.prescription.findFirst({ where: { rxNumber: 'RX-T-1' } });
    const res = await api().post('/api/v1/sales').set(auth(state.pharmToken)).send({
      items: [{ productId: state.tram.id, qty: 2 }], prescriptionId: rx!.id, patientId: state.patient.id,
      payments: [{ method: 'CASH', amountMinor: 999999 }],
    });
    expect(res.status).toBe(201);
    const entries = await prisma.controlledRegisterEntry.findMany({ where: { productId: state.tram.id }, orderBy: { createdAt: 'asc' } });
    expect(entries).toHaveLength(1);
    expect(entries[0].qtyOut).toBe(2);
    expect(entries[0].balanceAfter).toBe(-2);
    expect(entries[0].rxNumber).toBe('RX-T-1');
  });
});

describe('inventory, purchasing and reports', () => {
  it('receives a purchase order into a new batch', async () => {
    const supplier = await prisma.supplier.create({ data: { branchId: state.branchId, name: 'Supplier A' } });
    const po = await api().post('/api/v1/purchasing/purchase-orders').set(auth(state.ownerToken)).send({
      supplierId: supplier.id, items: [{ productId: state.para.id, qty: 50, unitCostMinor: 550, taxPct: 14 }],
    });
    expect(po.status).toBe(201);
    const receive = await api().post(`/api/v1/purchasing/purchase-orders/${po.body.id}/receive`).set(auth(state.ownerToken)).send({
      invoiceNo: 'INV-1',
      items: [{ purchaseOrderItemId: po.body.items[0].id, batchNo: 'NEW-1', expiryDate: new Date(Date.now() + 400 * 86400000).toISOString(), qty: 50, unitCostMinor: 550 }],
    });
    expect(receive.status).toBe(201);
    const batch = await prisma.batch.findFirst({ where: { batchNo: 'NEW-1' } });
    expect(batch!.qtyOnHand).toBe(50);
    const updatedPo = await prisma.purchaseOrder.findUnique({ where: { id: po.body.id } });
    expect(updatedPo!.status).toBe('RECEIVED');
  });

  it('rejects receiving an already-expired batch', async () => {
    const supplier = await prisma.supplier.findFirst();
    const po = await api().post('/api/v1/purchasing/purchase-orders').set(auth(state.ownerToken)).send({
      supplierId: supplier!.id, items: [{ productId: state.para.id, qty: 10, unitCostMinor: 500, taxPct: 14 }],
    });
    const res = await api().post(`/api/v1/purchasing/purchase-orders/${po.body.id}/receive`).set(auth(state.ownerToken)).send({
      items: [{ purchaseOrderItemId: po.body.items[0].id, batchNo: 'OLD', expiryDate: new Date(Date.now() - 86400000).toISOString(), qty: 10, unitCostMinor: 500 }],
    });
    expect(res.status).toBe(400);
  });

  it('adjusts stock and writes an audit entry', async () => {
    const batch = await prisma.batch.findFirst({ where: { batchNo: 'P1' } });
    const res = await api().post('/api/v1/inventory/adjust').set(auth(state.ownerToken)).send({ batchId: batch!.id, qtyDelta: -3, reason: 'DAMAGE', note: 'broken box' });
    expect(res.status).toBe(200);
    expect(res.body.qtyOnHand).toBe(batch!.qtyOnHand - 3);
    const audits = await prisma.auditLog.findMany({ where: { action: 'inventory.adjust' } });
    expect(audits.length).toBeGreaterThan(0);
  });

  it('serves reports as JSON, CSV and PDF', async () => {
    const json = await api().get('/api/v1/reports/sales-summary').set(auth(state.ownerToken));
    expect(json.status).toBe(200);
    expect(Array.isArray(json.body.rows)).toBe(true);
    const csv = await api().get('/api/v1/reports/top-movers?format=csv').set(state.ownerToken ? auth(state.ownerToken) : {});
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    const pdf = await api().get('/api/v1/reports/sales-summary?format=pdf').set(auth(state.ownerToken));
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
  });

  it('includes records from the whole of the "to" day in report ranges', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const sale = await api().post('/api/v1/sales').set(auth(state.cashierToken)).send({
      items: [{ productId: state.para.id, qty: 1 }],
      payments: [{ method: 'CASH', amountMinor: 2000 }],
    });
    expect(sale.status).toBe(201);
    const res = await api().get(`/api/v1/reports/sales-summary?from=${today}&to=${today}`).set(auth(state.ownerToken));
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBeGreaterThan(0);
    expect(res.body.rows[0].orders).toBeGreaterThan(0);
  });

  it('exposes the OpenAPI document', async () => {
    const res = await api().get('/api/v1/openapi.json');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.paths).length).toBeGreaterThan(20);
  });
});

describe('branch transfers', () => {
  it('moves stock between branches and keeps the ledger on both sides', async () => {
    const target = await prisma.branch.create({ data: { code: 'B2', name: 'Second branch', timezone: 'UTC' } });
    const batch = await prisma.batch.findFirst({ where: { batchNo: 'P1' } });
    const before = batch!.qtyOnHand;
    const res = await api().post('/api/v1/inventory/transfers').set(auth(state.ownerToken)).send({
      toBranchId: target.id, items: [{ batchId: batch!.id, qty: 5 }], note: 'weekly top-up',
    });
    expect(res.status).toBe(201);
    const source = await prisma.batch.findUnique({ where: { id: batch!.id } });
    expect(source!.qtyOnHand).toBe(before - 5);
    const created = await prisma.batch.findFirst({ where: { branchId: target.id, batchNo: 'P1' } });
    expect(created!.qtyOnHand).toBe(5);
    const movements = await prisma.stockMovement.findMany({ where: { refType: 'StockTransfer' }, orderBy: { createdAt: 'asc' } });
    expect(movements.map((m) => m.type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
  });

  it('refuses a transfer that would move more than the batch holds', async () => {
    const target = await prisma.branch.findFirst({ where: { code: 'B2' } });
    const batch = await prisma.batch.findFirst({ where: { batchNo: 'P1' } });
    const res = await api().post('/api/v1/inventory/transfers').set(auth(state.ownerToken)).send({
      toBranchId: target!.id, items: [{ batchId: batch!.id, qty: 100000 }],
    });
    expect(res.status).toBe(400);
  });
});

describe('insurance claims', () => {
  it('creates and submits a claim for an insured sale', async () => {
    const provider = await prisma.insuranceProvider.create({ data: { branchId: state.branchId, name: 'Test Insurer', copayPct: 70 } });
    const sale = await api().post('/api/v1/sales').set(auth(state.cashierToken)).send({
      items: [{ productId: state.para.id, qty: 2 }],
      insuranceProviderId: provider.id, coveragePct: 70,
      payments: [{ method: 'CASH', amountMinor: 1000 }],
    });
    expect(sale.status).toBe(201);
    expect(sale.body.sale.insuranceCoveredMinor).toBeGreaterThan(0);

    const pending = await api().get('/api/v1/insurance/pending').set(auth(state.ownerToken));
    expect(pending.body.items.some((s: any) => s.id === sale.body.sale.id)).toBe(true);

    const claim = await api().post('/api/v1/insurance/claims').set(auth(state.ownerToken)).send({ saleId: sale.body.sale.id, submit: true });
    expect(claim.status).toBe(201);
    expect(claim.body.status).toBe('SUBMITTED');
    expect(claim.body.externalRef).toBeTruthy();

    const again = await api().post('/api/v1/insurance/claims').set(auth(state.ownerToken)).send({ saleId: sale.body.sale.id, submit: true });
    expect(again.status).toBe(400);

    const adjudicated = await api().patch(`/api/v1/insurance/claims/${claim.body.id}`).set(auth(state.ownerToken)).send({ status: 'ACCEPTED' });
    expect(adjudicated.body.status).toBe('ACCEPTED');
  });
});

describe('two-factor recovery codes', () => {
  it('enables 2FA, returns recovery codes, and lets a code replace the authenticator', async () => {
    const login = await api().post('/api/v1/auth/login').send({ email: 'cash@test.local', password: 'Passw0rd!' });
    const token = login.body.accessToken;
    const setup = await api().post('/api/v1/auth/2fa/setup').set(auth(token)).send({});
    const secret = setup.body.secret;
    const { totpCode } = await import('../src/lib/auth');
    const enable = await api().post('/api/v1/auth/2fa/enable').set(auth(token)).send({ code: totpCode(secret) });
    expect(enable.status).toBe(200);
    expect(enable.body.recoveryCodes).toHaveLength(10);

    const noCode = await api().post('/api/v1/auth/login').send({ email: 'cash@test.local', password: 'Passw0rd!' });
    expect(noCode.status).toBe(401);
    expect(noCode.body.error.code).toBe('TOTP_REQUIRED');

    const withTotp = await api().post('/api/v1/auth/login').send({ email: 'cash@test.local', password: 'Passw0rd!', totp: totpCode(secret) });
    expect(withTotp.status).toBe(200);

    const withRecovery = await api().post('/api/v1/auth/login').send({ email: 'cash@test.local', password: 'Passw0rd!', totp: enable.body.recoveryCodes[0] });
    expect(withRecovery.status).toBe(200);

    const reuse = await api().post('/api/v1/auth/login').send({ email: 'cash@test.local', password: 'Passw0rd!', totp: enable.body.recoveryCodes[0] });
    expect(reuse.status).toBe(401);

    await api().post('/api/v1/auth/2fa/disable').set(auth(withRecovery.body.accessToken)).send({ code: totpCode(secret) });
  });
});
