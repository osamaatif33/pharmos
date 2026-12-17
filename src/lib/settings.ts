import { prisma } from '../db';

/**
 * Every pharmacy-facing value that varies by country/branch lives here.
 * Nothing in the code may hard-code a tax rate, currency, law or date format.
 */
export interface PharmacyConfig {
  pharmacyName: string;
  legalName: string;
  licenseNo: string;
  currency: string;
  currencyExponent: number;
  currencySymbol: string;
  taxRatePct: number;
  taxInclusive: boolean;
  taxLabel: string;
  locale: string;
  fallbackLocale: string;
  dateFormat: string;
  timezone: string;
  countryProfile: string;
  paymentMethods: string[];
  receipt: { header: string; footer: string; showTaxId: boolean; taxId: string; showPharmacist: boolean };
  loyalty: { enabled: boolean; pointsPerCurrencyUnit: number; redeemValueMinor: number; minRedeemPoints: number };
  expiryAlertDays: number[];
  lowStockAlerts: boolean;
  rx: { validityDays: number; requireVerifiedForRxOnly: boolean; allowPartialDispense: boolean };
  controlled: { enabled: boolean; requirePatientId: boolean; requireRxNumber: boolean; pharmacistOnly: boolean };
  safety: { enabled: boolean; blockOnWarnings: boolean; requirePharmacistOverride: boolean; maxDoseCheck: boolean; duplicateTherapyCheck: boolean };
  insurance: { enabled: boolean; defaultCoveragePct: number };
  delivery: { enabled: boolean; defaultFeeMinor: number };
  notifications: { provider: string; senderId: string; refillReminderDays: number };
  retention: { patientDataDays: number; auditLogDays: number };
  barcode: { usbScannerEnabled: boolean; prefix: string };
  numbering: { salePrefix: string; rxPrefix: string; poPrefix: string; receiptPrefix: string; returnPrefix: string };
}

export const DEFAULT_CONFIG: PharmacyConfig = {
  pharmacyName: 'PharmOS Pharmacy',
  legalName: '',
  licenseNo: '',
  currency: 'EGP',
  currencyExponent: 2,
  currencySymbol: 'E£',
  taxRatePct: 14,
  taxInclusive: false,
  taxLabel: 'VAT',
  locale: 'ar',
  fallbackLocale: 'en',
  dateFormat: 'yyyy-MM-dd',
  timezone: 'Africa/Cairo',
  countryProfile: 'EG',
  paymentMethods: ['CASH', 'CARD', 'WALLET', 'INSURANCE'],
  receipt: { header: '', footer: 'Thank you', showTaxId: false, taxId: '', showPharmacist: true },
  loyalty: { enabled: true, pointsPerCurrencyUnit: 1, redeemValueMinor: 10, minRedeemPoints: 100 },
  expiryAlertDays: [30, 60, 90],
  lowStockAlerts: true,
  rx: { validityDays: 30, requireVerifiedForRxOnly: true, allowPartialDispense: true },
  controlled: { enabled: true, requirePatientId: true, requireRxNumber: true, pharmacistOnly: true },
  safety: { enabled: true, blockOnWarnings: true, requirePharmacistOverride: true, maxDoseCheck: true, duplicateTherapyCheck: true },
  insurance: { enabled: false, defaultCoveragePct: 0 },
  delivery: { enabled: true, defaultFeeMinor: 0 },
  notifications: { provider: 'mock', senderId: 'PHARMOS', refillReminderDays: 3 },
  retention: { patientDataDays: 1825, auditLogDays: 2555 },
  barcode: { usbScannerEnabled: true, prefix: '' },
  numbering: { salePrefix: 'SL', rxPrefix: 'RX', poPrefix: 'PO', receiptPrefix: 'GR', returnPrefix: 'RT' },
};

function deepMerge<T>(base: T, patch: any): T {
  if (patch === null || patch === undefined) return base;
  if (typeof base !== 'object' || Array.isArray(base) || base === null) return patch as T;
  const out: any = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = k in (base as any) ? deepMerge((base as any)[k], v) : v;
  }
  return out;
}

const cache = new Map<string, { at: number; value: PharmacyConfig }>();
const TTL = 2000;

export async function getConfig(branchId?: string | null): Promise<PharmacyConfig> {
  const key = branchId ?? 'global';
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const rows = await prisma.setting.findMany({
    where: { key: 'config', OR: [{ branchId: null }, ...(branchId ? [{ branchId }] : [])] },
  });
  let cfg: any = { ...DEFAULT_CONFIG };
  for (const row of rows.filter((r) => r.branchId === null)) cfg = deepMerge(cfg, row.value);
  for (const row of rows.filter((r) => r.branchId !== null)) cfg = deepMerge(cfg, row.value);
  cache.set(key, { at: Date.now(), value: cfg as PharmacyConfig });
  return cfg as PharmacyConfig;
}

export function invalidateConfigCache() { cache.clear(); }

export async function setSetting(key: string, value: unknown, opts: { branchId?: string | null; actorId?: string | null }) {
  const branchId: string | null = opts.branchId ?? null;
  const existing = await prisma.setting.findFirst({ where: { branchId, key } });
  const row = existing
    ? await prisma.setting.update({ where: { id: existing.id }, data: { value: value as any, updatedBy: opts.actorId ?? null } })
    : await prisma.setting.create({ data: { branchId, key, value: value as any, updatedBy: opts.actorId ?? null } });
  invalidateConfigCache();
  return row;
}

export function taxRateFor(cfg: PharmacyConfig, productTaxPct?: number | null): number {
  return productTaxPct === null || productTaxPct === undefined ? cfg.taxRatePct : productTaxPct;
}
