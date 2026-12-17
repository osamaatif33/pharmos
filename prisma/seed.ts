import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { computeLine, roundHalfUp } from '../src/lib/money';

const prisma = new PrismaClient();

const TABLES = ['Notification', 'SafetyOverride', 'ControlledRegisterEntry', 'Delivery', 'CashSession', 'HeldCart', 'SaleReturnItem', 'SaleReturn', 'Payment', 'SaleItemBatch', 'SaleItem', 'Sale', 'PrescriptionEvent', 'PrescriptionItem', 'Prescription', 'Doctor', 'LoyaltyTransaction', 'PatientChronicMed', 'PatientAllergy', 'Patient', 'SupplierReturn', 'SupplierPayment', 'GoodsReceiptItem', 'GoodsReceipt', 'PurchaseOrderItem', 'PurchaseOrder', 'Supplier', 'StockCountLine', 'StockCount', 'StockMovement', 'Batch', 'Product', 'Category', 'InsuranceProvider', 'InteractionRule', 'AllergyClassRule', 'MaxDoseRule', 'AuditLog', 'RefreshToken', 'User', 'Setting', 'CountryProfile', 'Branch'];

async function reset() {
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${TABLES.map((t) => `"${t}"`).join(', ')} CASCADE`);
}

const PROFILES = [
  { code: 'EG', name: 'Egypt', currency: 'EGP', currencyExponent: 2, currencySymbol: 'E£', taxRatePct: 14, taxInclusive: true, dateFormat: 'dd/MM/yyyy', locale: 'ar', timezone: 'Africa/Cairo', paymentMethods: ['CASH', 'CARD', 'WALLET', 'INSURANCE'], rxValidityDays: 30, retentionDays: 1825, notes: 'VAT 14% included in shelf price is common practice; confirm with your accountant.' },
  { code: 'AE', name: 'United Arab Emirates', currency: 'AED', currencyExponent: 2, currencySymbol: 'AED', taxRatePct: 5, taxInclusive: true, dateFormat: 'dd/MM/yyyy', locale: 'ar', timezone: 'Asia/Dubai', paymentMethods: ['CASH', 'CARD', 'WALLET', 'INSURANCE'], rxValidityDays: 30, retentionDays: 1825, notes: 'VAT 5%.' },
  { code: 'SA', name: 'Saudi Arabia', currency: 'SAR', currencyExponent: 2, currencySymbol: 'SR', taxRatePct: 15, taxInclusive: true, dateFormat: 'dd/MM/yyyy', locale: 'ar', timezone: 'Asia/Riyadh', paymentMethods: ['CASH', 'CARD', 'WALLET', 'INSURANCE'], rxValidityDays: 30, retentionDays: 1825, notes: 'VAT 15%.' },
  { code: 'US', name: 'United States', currency: 'USD', currencyExponent: 2, currencySymbol: '$', taxRatePct: 0, taxInclusive: false, dateFormat: 'MM/dd/yyyy', locale: 'en', timezone: 'America/New_York', paymentMethods: ['CASH', 'CARD', 'INSURANCE'], rxValidityDays: 365, retentionDays: 2190, notes: 'Sales tax varies by state/county - set it in Settings; HIPAA obligations apply.' },
  { code: 'GB', name: 'United Kingdom', currency: 'GBP', currencyExponent: 2, currencySymbol: '£', taxRatePct: 20, taxInclusive: true, dateFormat: 'dd/MM/yyyy', locale: 'en', timezone: 'Europe/London', paymentMethods: ['CASH', 'CARD'], rxValidityDays: 180, retentionDays: 2190, notes: 'VAT 20%; most prescriptions are NHS-funded - configure the insurance module accordingly.' },
  { code: 'DE', name: 'Germany', currency: 'EUR', currencyExponent: 2, currencySymbol: '€', taxRatePct: 19, taxInclusive: true, dateFormat: 'dd.MM.yyyy', locale: 'de', timezone: 'Europe/Berlin', paymentMethods: ['CASH', 'CARD', 'INSURANCE'], rxValidityDays: 28, retentionDays: 3650, notes: 'VAT 19% (7% for some medicines) - set per product where needed.' },
  { code: 'FR', name: 'France', currency: 'EUR', currencyExponent: 2, currencySymbol: '€', taxRatePct: 20, taxInclusive: true, dateFormat: 'dd/MM/yyyy', locale: 'fr', timezone: 'Europe/Paris', paymentMethods: ['CASH', 'CARD', 'INSURANCE'], rxValidityDays: 30, retentionDays: 3650, notes: '' },
  { code: 'IN', name: 'India', currency: 'INR', currencyExponent: 2, currencySymbol: '₹', taxRatePct: 12, taxInclusive: true, dateFormat: 'dd/MM/yyyy', locale: 'en', timezone: 'Asia/Kolkata', paymentMethods: ['CASH', 'CARD', 'WALLET', 'UPI'], rxValidityDays: 30, retentionDays: 1095, notes: 'GST slabs vary by product (5/12/18%) - set per product.' },
  { code: 'JP', name: 'Japan', currency: 'JPY', currencyExponent: 0, currencySymbol: '¥', taxRatePct: 10, taxInclusive: true, dateFormat: 'yyyy/MM/dd', locale: 'ja', timezone: 'Asia/Tokyo', paymentMethods: ['CASH', 'CARD', 'WALLET'], rxValidityDays: 4, retentionDays: 1825, notes: 'Yen has no minor unit: currencyExponent is 0.' },
  { code: 'KE', name: 'Kenya', currency: 'KES', currencyExponent: 2, currencySymbol: 'KSh', taxRatePct: 16, taxInclusive: true, dateFormat: 'dd/MM/yyyy', locale: 'en', timezone: 'Africa/Nairobi', paymentMethods: ['CASH', 'CARD', 'WALLET'], rxValidityDays: 30, retentionDays: 1825, notes: 'VAT 16%.' },
];

const CATEGORIES = [
  ['Analgesics', 'مسكنات'], ['Antibiotics', 'مضادات حيوية'], ['Cardiovascular', 'أدوية القلب'],
  ['Diabetes', 'أدوية السكري'], ['Respiratory', 'أدوية الجهاز التنفسي'], ['Gastro', 'أدوية الجهاز الهضمي'],
  ['Dermatology', 'أدوية الجلدية'], ['Vitamins', 'فيتامينات'], ['Controlled', 'أدوية مراقبة'],
];

type P = { sku: string; en: string; ar: string; ing: string; cls: string; form: string; strength: string; price: number; cost: number; rx?: boolean; ctrl?: boolean; sched?: string; cat: string; min?: number; unit?: string };

const PRODUCTS: P[] = [
  { sku: 'PARA500', en: 'Paracetamol 500mg Tablets', ar: 'باراسيتامول ٥٠٠ مجم أقراص', ing: 'paracetamol', cls: 'analgesic', form: 'tablet', strength: '500mg', price: 2500, cost: 1500, cat: 'Analgesics', min: 40 },
  { sku: 'PARASYP', en: 'Paracetamol 120mg/5ml Syrup', ar: 'باراسيتامول شراب', ing: 'paracetamol', cls: 'analgesic', form: 'syrup', strength: '120mg/5ml', price: 3200, cost: 1900, cat: 'Analgesics', min: 20 },
  { sku: 'IBU400', en: 'Ibuprofen 400mg Tablets', ar: 'ايبوبروفين ٤٠٠ مجم', ing: 'ibuprofen', cls: 'nsaid', form: 'tablet', strength: '400mg', price: 3000, cost: 1800, cat: 'Analgesics', min: 30 },
  { sku: 'DICLO50', en: 'Diclofenac 50mg Tablets', ar: 'ديكلوفيناك ٥٠ مجم', ing: 'diclofenac', cls: 'nsaid', form: 'tablet', strength: '50mg', price: 2800, cost: 1700, cat: 'Analgesics', min: 25 },
  { sku: 'ASP75', en: 'Aspirin 75mg Tablets', ar: 'أسبرين ٧٥ مجم', ing: 'aspirin', cls: 'nsaid', form: 'tablet', strength: '75mg', price: 2200, cost: 1200, cat: 'Cardiovascular', min: 30 },
  { sku: 'AMOX500', en: 'Amoxicillin 500mg Capsules', ar: 'أموكسيسيلين ٥٠٠ مجم', ing: 'amoxicillin', cls: 'penicillin', form: 'capsule', strength: '500mg', price: 5500, cost: 3400, rx: true, cat: 'Antibiotics', min: 20 },
  { sku: 'AZITH500', en: 'Azithromycin 500mg Tablets', ar: 'أزيثرومايسين ٥٠٠ مجم', ing: 'azithromycin', cls: 'macrolide', form: 'tablet', strength: '500mg', price: 9500, cost: 6200, rx: true, cat: 'Antibiotics', min: 15 },
  { sku: 'CLARI500', en: 'Clarithromycin 500mg Tablets', ar: 'كلاريثرومايسين ٥٠٠ مجم', ing: 'clarithromycin', cls: 'macrolide', form: 'tablet', strength: '500mg', price: 11000, cost: 7400, rx: true, cat: 'Antibiotics', min: 10 },
  { sku: 'CIPRO500', en: 'Ciprofloxacin 500mg Tablets', ar: 'سيبروفلوكساسين ٥٠٠ مجم', ing: 'ciprofloxacin', cls: 'fluoroquinolone', form: 'tablet', strength: '500mg', price: 7800, cost: 4900, rx: true, cat: 'Antibiotics', min: 15 },
  { sku: 'MET500', en: 'Metformin 500mg Tablets', ar: 'ميتفورمين ٥٠٠ مجم', ing: 'metformin', cls: 'biguanide', form: 'tablet', strength: '500mg', price: 3500, cost: 2100, rx: true, cat: 'Diabetes', min: 30 },
  { sku: 'GLIM2', en: 'Glimepiride 2mg Tablets', ar: 'جليمبريد ٢ مجم', ing: 'glimepiride', cls: 'sulfonylurea', form: 'tablet', strength: '2mg', price: 4200, cost: 2600, rx: true, cat: 'Diabetes', min: 20 },
  { sku: 'INSGLAR', en: 'Insulin Glargine 100IU/ml Pen', ar: 'أنسولين جلارجين', ing: 'insulin glargine', cls: 'insulin', form: 'injection', strength: '100IU/ml', price: 21000, cost: 16000, rx: true, cat: 'Diabetes', min: 10 },
  { sku: 'ATOR20', en: 'Atorvastatin 20mg Tablets', ar: 'أتورفاستاتين ٢٠ مجم', ing: 'atorvastatin', cls: 'statin', form: 'tablet', strength: '20mg', price: 6200, cost: 3900, rx: true, cat: 'Cardiovascular', min: 25 },
  { sku: 'SIMVA20', en: 'Simvastatin 20mg Tablets', ar: 'سيمفاستاتين ٢٠ مجم', ing: 'simvastatin', cls: 'statin', form: 'tablet', strength: '20mg', price: 4800, cost: 3000, rx: true, cat: 'Cardiovascular', min: 20 },
  { sku: 'WARF5', en: 'Warfarin 5mg Tablets', ar: 'وارفارين ٥ مجم', ing: 'warfarin', cls: 'anticoagulant', form: 'tablet', strength: '5mg', price: 5200, cost: 3300, rx: true, cat: 'Cardiovascular', min: 15 },
  { sku: 'ENAL10', en: 'Enalapril 10mg Tablets', ar: 'إينالابريل ١٠ مجم', ing: 'enalapril', cls: 'ace inhibitor', form: 'tablet', strength: '10mg', price: 3900, cost: 2400, rx: true, cat: 'Cardiovascular', min: 20 },
  { sku: 'AMLO5', en: 'Amlodipine 5mg Tablets', ar: 'أملوديبين ٥ مجم', ing: 'amlodipine', cls: 'calcium channel blocker', form: 'tablet', strength: '5mg', price: 3600, cost: 2200, rx: true, cat: 'Cardiovascular', min: 25 },
  { sku: 'BISOP5', en: 'Bisoprolol 5mg Tablets', ar: 'بيسوبرولول ٥ مجم', ing: 'bisoprolol', cls: 'beta blocker', form: 'tablet', strength: '5mg', price: 4100, cost: 2500, rx: true, cat: 'Cardiovascular', min: 20 },
  { sku: 'OMEP20', en: 'Omeprazole 20mg Capsules', ar: 'أوميبرازول ٢٠ مجم', ing: 'omeprazole', cls: 'proton pump inhibitor', form: 'capsule', strength: '20mg', price: 4600, cost: 2900, cat: 'Gastro', min: 30 },
  { sku: 'RANT150', en: 'Ranitidine 150mg Tablets', ar: 'رانيتيدين ١٥٠ مجم', ing: 'ranitidine', cls: 'h2 blocker', form: 'tablet', strength: '150mg', price: 3100, cost: 1900, cat: 'Gastro', min: 20 },
  { sku: 'ORS', en: 'Oral Rehydration Salts Sachets', ar: 'أكياس معالجة الجفاف', ing: 'oral rehydration salts', cls: 'electrolyte', form: 'sachet', strength: '20.5g', price: 1800, cost: 1000, cat: 'Gastro', min: 50 },
  { sku: 'SALB100', en: 'Salbutamol 100mcg Inhaler', ar: 'سالبوتامول بخاخ', ing: 'salbutamol', cls: 'beta-2 agonist', form: 'inhaler', strength: '100mcg', price: 8800, cost: 5900, rx: true, cat: 'Respiratory', min: 15 },
  { sku: 'BUDES200', en: 'Budesonide 200mcg Inhaler', ar: 'بوديسونيد بخاخ', ing: 'budesonide', cls: 'corticosteroid', form: 'inhaler', strength: '200mcg', price: 14500, cost: 10200, rx: true, cat: 'Respiratory', min: 10 },
  { sku: 'CETI10', en: 'Cetirizine 10mg Tablets', ar: 'سيتيريزين ١٠ مجم', ing: 'cetirizine', cls: 'antihistamine', form: 'tablet', strength: '10mg', price: 2400, cost: 1400, cat: 'Respiratory', min: 40 },
  { sku: 'LORA10', en: 'Loratadine 10mg Tablets', ar: 'لوراتادين ١٠ مجم', ing: 'loratadine', cls: 'antihistamine', form: 'tablet', strength: '10mg', price: 2600, cost: 1500, cat: 'Respiratory', min: 30 },
  { sku: 'PRED5', en: 'Prednisolone 5mg Tablets', ar: 'بريدنيزولون ٥ مجم', ing: 'prednisolone', cls: 'corticosteroid', form: 'tablet', strength: '5mg', price: 3300, cost: 2000, rx: true, cat: 'Respiratory', min: 20 },
  { sku: 'BETACRM', en: 'Betamethasone 0.1% Cream 15g', ar: 'بيتاميثازون كريم', ing: 'betamethasone', cls: 'topical steroid', form: 'cream', strength: '0.1%', price: 3700, cost: 2300, cat: 'Dermatology', min: 20 },
  { sku: 'CLOTCRM', en: 'Clotrimazole 1% Cream 20g', ar: 'كلوتريمازول كريم', ing: 'clotrimazole', cls: 'antifungal', form: 'cream', strength: '1%', price: 3400, cost: 2000, cat: 'Dermatology', min: 20 },
  { sku: 'VITD3', en: 'Vitamin D3 50000IU Capsules', ar: 'فيتامين د ٥٠٠٠٠ وحدة', ing: 'cholecalciferol', cls: 'vitamin', form: 'capsule', strength: '50000IU', price: 5600, cost: 3600, cat: 'Vitamins', min: 25 },
  { sku: 'FERRON', en: 'Ferrous Fumarate 200mg Tablets', ar: 'فيروز فيومارات', ing: 'ferrous fumarate', cls: 'iron supplement', form: 'tablet', strength: '200mg', price: 2900, cost: 1700, cat: 'Vitamins', min: 30 },
  { sku: 'OMEGA3', en: 'Omega-3 1000mg Capsules', ar: 'أوميجا ٣', ing: 'omega-3', cls: 'supplement', form: 'capsule', strength: '1000mg', price: 12000, cost: 8500, cat: 'Vitamins', min: 10 },
  { sku: 'TRAM50', en: 'Tramadol 50mg Capsules', ar: 'ترامادول ٥٠ مجم', ing: 'tramadol', cls: 'opioid analgesic', form: 'capsule', strength: '50mg', price: 6400, cost: 4200, rx: true, ctrl: true, sched: 'Schedule IV', cat: 'Controlled', min: 10 },
  { sku: 'MORPH10', en: 'Morphine Sulfate 10mg Tablets', ar: 'مورفين ١٠ مجم', ing: 'morphine', cls: 'opioid analgesic', form: 'tablet', strength: '10mg', price: 9500, cost: 6800, rx: true, ctrl: true, sched: 'Schedule II', cat: 'Controlled', min: 5 },
  { sku: 'CODEI30', en: 'Codeine Phosphate 30mg Tablets', ar: 'كودايين ٣٠ مجم', ing: 'codeine', cls: 'opioid analgesic', form: 'tablet', strength: '30mg', price: 5800, cost: 3900, rx: true, ctrl: true, sched: 'Schedule III', cat: 'Controlled', min: 8 },
  { sku: 'SILD50', en: 'Sildenafil 50mg Tablets', ar: 'سيلدينافيل ٥٠ مجم', ing: 'sildenafil', cls: 'pde5 inhibitor', form: 'tablet', strength: '50mg', price: 7500, cost: 5000, rx: true, cat: 'Cardiovascular', min: 10 },
  { sku: 'ISOSORB', en: 'Isosorbide Dinitrate 5mg Tablets', ar: 'أيزوسوربيد', ing: 'isosorbide dinitrate', cls: 'nitrate', form: 'tablet', strength: '5mg', price: 4300, cost: 2700, rx: true, cat: 'Cardiovascular', min: 10 },
  { sku: 'AMOXCLAV', en: 'Amoxicillin/Clavulanate 625mg', ar: 'أموكسيسيلين كلافولانيك', ing: 'amoxicillin', cls: 'penicillin', form: 'tablet', strength: '625mg', price: 9800, cost: 6600, rx: true, cat: 'Antibiotics', min: 15 },
  { sku: 'SERTRA50', en: 'Sertraline 50mg Tablets', ar: 'سيرترالين ٥٠ مجم', ing: 'sertraline', cls: 'ssri', form: 'tablet', strength: '50mg', price: 6800, cost: 4400, rx: true, cat: 'Analgesics', min: 12 },
  { sku: 'DICLO_GEL', en: 'Diclofenac 1% Gel 30g', ar: 'ديكلوفيناك جل', ing: 'diclofenac', cls: 'nsaid', form: 'gel', strength: '1%', price: 3900, cost: 2400, cat: 'Dermatology', min: 20 },
];

async function main() {
  const existing = await prisma.branch.count().catch(() => 0);
  if (existing > 0 && process.env.FORCE_SEED !== 'true') {
    console.log(`Seed skipped: ${existing} branch(es) already exist. Set FORCE_SEED=true to reset.`);
    return;
  }
  console.log('Resetting data...');
  await reset();

  await prisma.countryProfile.createMany({ data: PROFILES.map((p) => ({ ...p, paymentMethods: p.paymentMethods as any, isBuiltIn: true })) });

  const branch = await prisma.branch.create({ data: { code: 'MAIN', name: 'PharmOS Demo Pharmacy', address: '12 El Nasr St, Nasr City, Cairo', phone: '+20 2 1234 5678', timezone: 'Africa/Cairo' } });
  const second = await prisma.branch.create({ data: { code: 'BR2', name: 'PharmOS Demo - Maadi Branch', address: '5 Road 9, Maadi, Cairo', phone: '+20 2 8765 4321', timezone: 'Africa/Cairo' } });

  const pw = async (p: string) => bcrypt.hash(p, 10);
  const owner = await prisma.user.create({ data: { email: 'owner@pharmos.app', fullName: 'Osama Atif', role: 'OWNER', passwordHash: await pw('Owner#12345'), branchId: branch.id, locale: 'ar', phone: '+201280146600' } });
  const pharmacist = await prisma.user.create({ data: { email: 'pharmacist@pharmos.app', fullName: 'Dr. Mona Hassan', role: 'PHARMACIST', passwordHash: await pw('Pharma#12345'), branchId: branch.id, locale: 'ar' } });
  const cashier = await prisma.user.create({ data: { email: 'cashier@pharmos.app', fullName: 'Karim Adel', role: 'CASHIER', passwordHash: await pw('Cashier#12345'), branchId: branch.id, locale: 'ar' } });
  const clerk = await prisma.user.create({ data: { email: 'inventory@pharmos.app', fullName: 'Sara Mahmoud', role: 'INVENTORY_CLERK', passwordHash: await pw('Stock#12345'), branchId: branch.id, locale: 'en' } });

  await prisma.setting.create({
    data: {
      key: 'config', branchId: null, updatedBy: owner.id,
      value: {
        pharmacyName: 'PharmOS Demo Pharmacy', legalName: 'PharmOS Demo LLC', licenseNo: 'PH-2026-0042', countryProfile: 'EG',
        currency: 'EGP', currencyExponent: 2, currencySymbol: 'E£', taxRatePct: 14, taxInclusive: true, taxLabel: 'VAT',
        locale: 'ar', fallbackLocale: 'en', dateFormat: 'dd/MM/yyyy', timezone: 'Africa/Cairo',
        receipt: { header: 'PharmOS Demo Pharmacy - Licensed Pharmacy', footer: 'Thank you for your visit. Keep your receipt.', showTaxId: true, taxId: '100-200-300', showPharmacist: true },
        loyalty: { enabled: true, pointsPerCurrencyUnit: 1, redeemValueMinor: 100, minRedeemPoints: 100 },
        insurance: { enabled: true, defaultCoveragePct: 70 },
        safety: { enabled: true, blockOnWarnings: true, requirePharmacistOverride: true, maxDoseCheck: true, duplicateTherapyCheck: true },
      } as any,
    },
  });

  const cats: Record<string, string> = {};
  for (const [en, ar] of CATEGORIES) {
    const c = await prisma.category.create({ data: { nameEn: en, nameAr: ar } });
    cats[en] = c.id;
  }

  const products: Record<string, any> = {};
  for (const p of PRODUCTS) {
    products[p.sku] = await prisma.product.create({
      data: {
        branchId: branch.id, sku: p.sku, barcode: `62${String(1000000 + PRODUCTS.indexOf(p)).padStart(11, '0')}`,
        nameEn: p.en, nameAr: p.ar, activeIngredient: p.ing, drugClass: p.cls, form: p.form, strength: p.strength,
        unitsPerPack: 1, unitLabel: p.form === 'tablet' ? 'tablet' : p.form === 'capsule' ? 'capsule' : p.form,
        isPrescription: !!p.rx, isControlled: !!p.ctrl, controlledSchedule: p.sched ?? null,
        costMinor: p.cost, priceMinor: p.price, minStockLevel: p.min ?? 10, reorderQty: (p.min ?? 10) * 2,
        categoryId: cats[p.cat],
      },
    });
  }

  // Deliberately low stock on a few lines so the alert screens have real data.
  for (const sku of ['SALB100', 'INSGLAR', 'MORPH10', 'BUDES200', 'OMEGA3']) {
    await prisma.product.update({ where: { id: products[sku].id }, data: { minStockLevel: 150, reorderQty: 100 } });
  }

  const suppliers = await Promise.all([
    prisma.supplier.create({ data: { branchId: branch.id, name: 'Nile Pharma Distribution', phone: '+20 100 111 2222', email: 'orders@nilepharma.example', taxId: 'TX-9911', paymentTermsDays: 30 } }),
    prisma.supplier.create({ data: { branchId: branch.id, name: 'Delta Medical Supplies', phone: '+20 100 333 4444', email: 'sales@deltamed.example', taxId: 'TX-9922', paymentTermsDays: 15 } }),
    prisma.supplier.create({ data: { branchId: branch.id, name: 'Cairo Health Import', phone: '+20 100 555 6666', email: 'hello@cairohealth.example', taxId: 'TX-9933', paymentTermsDays: 45 } }),
  ]);

  const today = new Date();
  const days = (n: number) => new Date(today.getTime() + n * 86_400_000);

  // Batches: two per product, staggered expiry, plus one deliberately expired batch.
  let idx = 0;
  for (const p of PRODUCTS) {
    const product = products[p.sku];
    const supplier = suppliers[idx % suppliers.length];
    const qtyA = 40 + ((idx * 7) % 60);
    const qtyB = 30 + ((idx * 5) % 40);
    const expA = days(120 + ((idx * 13) % 300));
    const expB = days(20 + ((idx * 3) % 60));
    await prisma.batch.create({ data: { branchId: branch.id, productId: product.id, batchNo: `B${2026}-${String(idx + 1).padStart(3, '0')}`, expiryDate: expA, qtyOnHand: qtyA, costMinor: p.cost, supplierId: supplier.id, receivedAt: days(-60) } });
    await prisma.batch.create({ data: { branchId: branch.id, productId: product.id, batchNo: `B${2026}-${String(idx + 1).padStart(3, '0')}-S`, expiryDate: expB, qtyOnHand: qtyB, costMinor: p.cost, supplierId: supplier.id, receivedAt: days(-30) } });
    if (idx % 9 === 0) {
      await prisma.batch.create({ data: { branchId: branch.id, productId: product.id, batchNo: `EXP-${idx}`, expiryDate: days(-15), qtyOnHand: 12, costMinor: p.cost, supplierId: supplier.id, receivedAt: days(-200) } });
    }
    idx++;
  }

  // Patients
  const patientData = [
    { fullName: 'Ahmed Samir', phone: '+201001234567', dob: '1985-04-12', allergies: [{ substance: 'penicillin', severity: 'MAJOR', reaction: 'Anaphylaxis' }], chronic: ['metformin'] },
    { fullName: 'Fatma Ibrahim', phone: '+201112345678', dob: '1972-09-03', allergies: [{ substance: 'nsaid', severity: 'MODERATE', reaction: 'Gastric upset' }], chronic: ['warfarin'] },
    { fullName: 'Youssef Kamal', phone: '+201223456789', dob: '1994-01-22', allergies: [], chronic: [] },
    { fullName: 'Mariam Adel', phone: '+201334567890', dob: '2001-07-30', allergies: [{ substance: 'sulfa', severity: 'MODERATE', reaction: 'Rash' }], chronic: [] },
    { fullName: 'Hassan Mostafa', phone: '+201445678901', dob: '1958-11-11', allergies: [], chronic: ['atorvastatin', 'amlodipine'] },
    { fullName: 'Nour El Sayed', phone: '+201556789012', dob: '1990-02-18', allergies: [], chronic: [] },
    { fullName: 'Salma Fouad', phone: '+201667890123', dob: '1988-06-25', allergies: [{ substance: 'aspirin', severity: 'MAJOR', reaction: 'Bronchospasm' }], chronic: [] },
    { fullName: 'Omar Tarek', phone: '+201778901234', dob: '1979-12-05', allergies: [], chronic: ['insulin glargine'] },
  ];
  const patients: any[] = [];
  for (let i = 0; i < patientData.length; i++) {
    const d = patientData[i];
    const patient = await prisma.patient.create({
      data: {
        branchId: branch.id, code: `P-MAIN-${String(i + 1).padStart(5, '0')}`, fullName: d.fullName, phone: d.phone,
        dateOfBirth: new Date(d.dob), gender: i % 2 === 0 ? 'male' : 'female', address: 'Cairo, Egypt',
        consentDataProcessing: true, consentMarketing: i % 2 === 0, consentAt: new Date(),
        loyaltyPoints: 120 + i * 40,
        allergies: { create: d.allergies.map((a) => ({ substance: a.substance, severity: a.severity as any, reaction: a.reaction })) },
      },
    });
    for (const c of d.chronic) {
      const prod = Object.values(products).find((p: any) => p.activeIngredient === c);
      await prisma.patientChronicMed.create({
        data: { patientId: patient.id, nameText: prod?.nameEn ?? c, productId: prod?.id ?? null, dose: '1 daily', refillDueAt: days(2 + i), remindersEnabled: true },
      });
    }
    patients.push(patient);
  }

  const doctors = await Promise.all([
    prisma.doctor.create({ data: { branchId: branch.id, name: 'Dr. Hala Nabil', licenseNo: 'MD-3391', clinic: 'Nasr City Clinic', phone: '+201000000001' } }),
    prisma.doctor.create({ data: { branchId: branch.id, name: 'Dr. Sherif Amin', licenseNo: 'MD-4120', clinic: 'Maadi Medical Center', phone: '+201000000002' } }),
    prisma.doctor.create({ data: { branchId: branch.id, name: 'Dr. Rania Youssef', licenseNo: 'MD-7781', clinic: 'Heliopolis Hospital', phone: '+201000000003' } }),
  ]);

  // Safety datasets (sample only - see README for connecting a licensed source)
  await prisma.interactionRule.createMany({
    data: [
      { ingredientA: 'warfarin', ingredientB: 'aspirin', severity: 'MAJOR', description: 'Greatly increased bleeding risk. Avoid unless specifically managed.' },
      { ingredientA: 'warfarin', ingredientB: 'ibuprofen', severity: 'MAJOR', description: 'NSAIDs increase bleeding risk with anticoagulants.' },
      { ingredientA: 'warfarin', ingredientB: 'diclofenac', severity: 'MAJOR', description: 'NSAIDs increase bleeding risk with anticoagulants.' },
      { ingredientA: 'simvastatin', ingredientB: 'clarithromycin', severity: 'CONTRAINDICATED', description: 'Macrolides raise simvastatin levels: rhabdomyolysis risk.' },
      { ingredientA: 'sildenafil', ingredientB: 'isosorbide dinitrate', severity: 'CONTRAINDICATED', description: 'Severe hypotension. Never combine nitrates with PDE5 inhibitors.' },
      { ingredientA: 'tramadol', ingredientB: 'sertraline', severity: 'MAJOR', description: 'Serotonin syndrome risk.' },
      { ingredientA: 'enalapril', ingredientB: 'ibuprofen', severity: 'MODERATE', description: 'NSAIDs reduce ACE inhibitor effect and may impair renal function.' },
      { ingredientA: 'metformin', ingredientB: 'ciprofloxacin', severity: 'MINOR', description: 'Fluoroquinolones may disturb glucose control.' },
      { ingredientA: 'prednisolone', ingredientB: 'ibuprofen', severity: 'MODERATE', description: 'Additive gastrointestinal ulcer risk.' },
    ],
  });
  await prisma.allergyClassRule.createMany({
    data: [
      { allergen: 'penicillin', matches: 'penicillin', matchType: 'class', severity: 'CONTRAINDICATED', description: 'Beta-lactam antibiotics share cross-reactivity.' },
      { allergen: 'nsaid', matches: 'nsaid', matchType: 'class', severity: 'MAJOR', description: 'NSAID class allergy.' },
      { allergen: 'aspirin', matches: 'nsaid', matchType: 'class', severity: 'MAJOR', description: 'Aspirin-sensitive patients may react to other NSAIDs.' },
      { allergen: 'sulfa', matches: 'sulfonamide', matchType: 'class', severity: 'MAJOR', description: 'Sulfonamide cross-reactivity.' },
    ],
  });
  await prisma.maxDoseRule.createMany({
    data: [
      { ingredient: 'paracetamol', maxDailyDose: 4000, unit: 'mg', notes: 'Adult maximum per 24h.' },
      { ingredient: 'ibuprofen', maxDailyDose: 2400, unit: 'mg', notes: 'Adult maximum per 24h.' },
      { ingredient: 'tramadol', maxDailyDose: 400, unit: 'mg', notes: 'Adult maximum per 24h.' },
    ],
  });

  await prisma.insuranceProvider.createMany({
    data: [
      { branchId: branch.id, name: 'Misr Health Insurance', copayPct: 70, contractNo: 'INS-2026-01' },
      { branchId: branch.id, name: 'Nile Care Plan', copayPct: 50, contractNo: 'INS-2026-02' },
    ],
  });

  // Prescriptions
  const rx1 = await prisma.prescription.create({
    data: {
      branchId: branch.id, patientId: patients[0].id, doctorId: doctors[0].id, rxNumber: 'RX-MAIN-000001',
      status: 'VERIFIED', verifiedById: pharmacist.id, verifiedAt: days(-2), refillsAllowed: 1,
      expiresAt: days(25), items: { create: [{ productId: products['AMOX500'].id, prescribedQty: 21, doseInstructions: '1 capsule three times daily for 7 days' }] },
      events: { create: [{ status: 'PENDING_VERIFICATION', actorId: cashier.id, note: 'Captured at counter' }, { status: 'VERIFIED', actorId: pharmacist.id, note: 'Verified against paper prescription' }] },
    },
  });
  const rx2 = await prisma.prescription.create({
    data: {
      branchId: branch.id, patientId: patients[4].id, doctorId: doctors[1].id, rxNumber: 'RX-MAIN-000002',
      status: 'PENDING_VERIFICATION', refillsAllowed: 0, expiresAt: days(20),
      items: { create: [{ productId: products['ATOR20'].id, prescribedQty: 30, doseInstructions: '1 tablet at night' }, { productId: products['AMLO5'].id, prescribedQty: 30, doseInstructions: '1 tablet morning' }] },
      events: { create: [{ status: 'PENDING_VERIFICATION', actorId: cashier.id, note: 'Awaiting pharmacist review' }] },
    },
  });
  const rx3 = await prisma.prescription.create({
    data: {
      branchId: branch.id, patientId: patients[1].id, doctorId: doctors[2].id, rxNumber: 'RX-MAIN-000003',
      status: 'VERIFIED', verifiedById: pharmacist.id, verifiedAt: days(-1), refillsAllowed: 2, expiresAt: days(28),
      items: { create: [{ productId: products['TRAM50'].id, prescribedQty: 20, doseInstructions: '1 capsule every 8 hours as needed', isControlled: true }] },
      events: { create: [{ status: 'VERIFIED', actorId: pharmacist.id, note: 'Controlled prescription verified' }] },
    },
  });

  // Historical sales across the last 45 days
  const sellable = Object.values(products).filter((p: any) => !p.isControlled);
  let saleSeq = 0;
  for (let d = 45; d >= 0; d--) {
    const perDay = 1 + ((d * 7) % 4);
    for (let k = 0; k < perDay; k++) {
      saleSeq++;
      const when = new Date(today.getTime() - d * 86_400_000 + (9 + k) * 3600_000);
      const lineCount = 1 + ((saleSeq * 3) % 3);
      const chosen: any[] = [];
      for (let l = 0; l < lineCount; l++) {
        const p = sellable[(saleSeq * 5 + l * 11) % sellable.length];
        if (chosen.find((c) => c.id === p.id)) continue;
        chosen.push(p);
      }
      const patient = saleSeq % 3 === 0 ? patients[saleSeq % patients.length] : null;
      let subtotal = 0, tax = 0, cost = 0;
      const lineResults = chosen.map((p) => {
        const qty = 1 + ((saleSeq + p.priceMinor) % 3);
        const line = computeLine({ qty, unitPriceMinor: p.priceMinor, taxPct: 14 }, true);
        subtotal += line.grossMinor; tax += line.taxMinor; cost += p.costMinor * qty;
        return { p, qty, line };
      });
      const total = lineResults.reduce((s, r) => s + r.line.totalMinor, 0);
      const cashierId = saleSeq % 4 === 0 ? pharmacist.id : cashier.id;
      const sale = await prisma.sale.create({
        data: {
          branchId: branch.id, number: `SL-MAIN-${String(saleSeq).padStart(6, '0')}`, cashierId,
          patientId: patient?.id ?? null, subtotalMinor: subtotal, discountMinor: 0, taxMinor: tax,
          totalMinor: total, costMinor: cost, currency: 'EGP', taxInclusive: true, createdAt: when,
          items: {
            create: lineResults.map((r) => ({
              productId: r.p.id, nameSnapshot: r.p.nameEn, qty: r.qty, unitPriceMinor: r.p.priceMinor,
              discountMinor: 0, taxPct: 14, taxMinor: r.line.taxMinor, lineTotalMinor: r.line.totalMinor, unitCostMinor: r.p.costMinor,
            })),
          },
          payments: { create: [{ method: saleSeq % 5 === 0 ? 'CARD' : 'CASH', amountMinor: total }] },
        },
        include: { items: true },
      });
      // Deduct from the earliest non-expired batches (FEFO)
      for (const item of sale.items) {
        let remaining = item.qty;
        const batches = await prisma.batch.findMany({ where: { branchId: branch.id, productId: item.productId, qtyOnHand: { gt: 0 }, expiryDate: { gt: today } }, orderBy: { expiryDate: 'asc' } });
        for (const b of batches) {
          if (remaining <= 0) break;
          const take = Math.min(b.qtyOnHand, remaining);
          await prisma.batch.update({ where: { id: b.id }, data: { qtyOnHand: { decrement: take } } });
          await prisma.saleItemBatch.create({ data: { saleItemId: item.id, batchId: b.id, qty: take, unitCostMinor: b.costMinor } });
          await prisma.stockMovement.create({
            data: { branchId: branch.id, productId: item.productId, batchId: b.id, type: 'SALE', qtyDelta: -take, balanceAfter: b.qtyOnHand - take, unitCostMinor: b.costMinor, refType: 'Sale', refId: sale.id, actorId: cashierId, createdAt: when },
          });
          remaining -= take;
        }
      }
    }
  }

  // A few sales for the second branch so branch scoping is visible
  for (let i = 1; i <= 5; i++) {
    const p = sellable[i];
    const line = computeLine({ qty: 2, unitPriceMinor: p.priceMinor, taxPct: 14 }, true);
    await prisma.sale.create({
      data: {
        branchId: second.id, number: `SL-BR2-${String(i).padStart(6, '0')}`, cashierId: owner.id,
        subtotalMinor: line.grossMinor, taxMinor: line.taxMinor, totalMinor: line.totalMinor, costMinor: p.costMinor * 2,
        currency: 'EGP', taxInclusive: true, createdAt: days(-i),
        items: { create: [{ productId: p.id, nameSnapshot: p.nameEn, qty: 2, unitPriceMinor: p.priceMinor, taxPct: 14, taxMinor: line.taxMinor, lineTotalMinor: line.totalMinor, unitCostMinor: p.costMinor }] },
        payments: { create: [{ method: 'CASH', amountMinor: line.totalMinor }] },
      },
    });
  }

  // Purchase orders + one received
  const po = await prisma.purchaseOrder.create({
    data: {
      branchId: branch.id, supplierId: suppliers[0].id, number: 'PO-MAIN-00001', status: 'RECEIVED', orderedAt: days(-20),
      expectedAt: days(-15), createdById: clerk.id, subtotalMinor: 0, taxMinor: 0, totalMinor: 0, currency: 'EGP',
      items: { create: [{ productId: products['PARA500'].id, qty: 100, unitCostMinor: 1500, taxPct: 14 }, { productId: products['CETI10'].id, qty: 80, unitCostMinor: 1400, taxPct: 14 }] },
    },
    include: { items: true },
  });
  const poTotals = po.items.reduce((s, i) => s + i.qty * i.unitCostMinor, 0);
  await prisma.purchaseOrder.update({ where: { id: po.id }, data: { subtotalMinor: poTotals, taxMinor: roundHalfUp(poTotals * 0.14), totalMinor: poTotals + roundHalfUp(poTotals * 0.14) } });
  const gr = await prisma.goodsReceipt.create({
    data: { branchId: branch.id, supplierId: suppliers[0].id, purchaseOrderId: po.id, number: 'GR-MAIN-00001', invoiceNo: 'INV-7781', invoiceTotalMinor: poTotals, receivedById: clerk.id, receivedAt: days(-15) },
  });
  for (const item of po.items) {
    await prisma.goodsReceiptItem.create({ data: { goodsReceiptId: gr.id, purchaseOrderItemId: item.id, productId: item.productId, batchNo: `GR-${item.id.slice(-4)}`, expiryDate: days(400), qty: item.qty, unitCostMinor: item.unitCostMinor, taxPct: 14 } });
    await prisma.purchaseOrderItem.update({ where: { id: item.id }, data: { receivedQty: item.qty } });
    const batch = await prisma.batch.create({ data: { branchId: branch.id, productId: item.productId, batchNo: `GR-${item.id.slice(-4)}`, expiryDate: days(400), qtyOnHand: item.qty, costMinor: item.unitCostMinor, supplierId: suppliers[0].id } });
    await prisma.stockMovement.create({ data: { branchId: branch.id, productId: item.productId, batchId: batch.id, type: 'RECEIPT', qtyDelta: item.qty, balanceAfter: item.qty, unitCostMinor: item.unitCostMinor, refType: 'GoodsReceipt', refId: gr.id, actorId: clerk.id } });
  }
  await prisma.purchaseOrder.create({
    data: {
      branchId: branch.id, supplierId: suppliers[1].id, number: 'PO-MAIN-00002', status: 'ORDERED', orderedAt: days(-2), expectedAt: days(5), createdById: clerk.id,
      subtotalMinor: 0, taxMinor: 0, totalMinor: 0, currency: 'EGP',
      items: { create: [{ productId: products['SALB100'].id, qty: 40, unitCostMinor: 5900, taxPct: 14 }, { productId: products['VITD3'].id, qty: 60, unitCostMinor: 3600, taxPct: 14 }] },
    },
  });
  await prisma.supplierPayment.create({ data: { branchId: branch.id, supplierId: suppliers[0].id, amountMinor: Math.round(poTotals * 0.6), method: 'TRANSFER', reference: 'TRX-991', actorId: owner.id } });

  // Controlled register rebuilt from the ledger so the running balance is exact
  for (const p of Object.values(products).filter((p: any) => p.isControlled)) {
    const batches = await prisma.batch.findMany({ where: { productId: p.id, branchId: branch.id } });
    let balance = 0;
    for (const b of batches) {
      balance += b.qtyOnHand;
      await prisma.controlledRegisterEntry.create({
        data: { branchId: branch.id, productId: p.id, entryType: 'RECEIPT', qtyIn: b.qtyOnHand, balanceAfter: balance, actorId: clerk.id, notes: `Opening stock batch ${b.batchNo}`, createdAt: b.receivedAt },
      });
    }
  }
  // One controlled dispense on the verified tramadol prescription
  const tram = products['TRAM50'];
  const tramBatches = await prisma.batch.findMany({ where: { productId: tram.id, branchId: branch.id, expiryDate: { gt: today } }, orderBy: { expiryDate: 'asc' } });
  const dispenseQty = 10;
  const tramLine = computeLine({ qty: dispenseQty, unitPriceMinor: tram.priceMinor, taxPct: 14 }, true);
  const controlledSale = await prisma.sale.create({
    data: {
      branchId: branch.id, number: 'SL-MAIN-900001', cashierId: pharmacist.id, patientId: patients[1].id, prescriptionId: rx3.id,
      subtotalMinor: tramLine.grossMinor, taxMinor: tramLine.taxMinor, totalMinor: tramLine.totalMinor, costMinor: tram.costMinor * dispenseQty,
      currency: 'EGP', taxInclusive: true, createdAt: days(-1),
      items: { create: [{ productId: tram.id, nameSnapshot: tram.nameEn, qty: dispenseQty, unitPriceMinor: tram.priceMinor, taxPct: 14, taxMinor: tramLine.taxMinor, lineTotalMinor: tramLine.totalMinor, unitCostMinor: tram.costMinor }] },
      payments: { create: [{ method: 'CASH', amountMinor: tramLine.totalMinor }] },
    },
    include: { items: true },
  });
  let left = dispenseQty;
  for (const b of tramBatches) {
    if (left <= 0) break;
    const take = Math.min(b.qtyOnHand, left);
    await prisma.batch.update({ where: { id: b.id }, data: { qtyOnHand: { decrement: take } } });
    await prisma.saleItemBatch.create({ data: { saleItemId: controlledSale.items[0].id, batchId: b.id, qty: take, unitCostMinor: b.costMinor } });
    await prisma.stockMovement.create({ data: { branchId: branch.id, productId: tram.id, batchId: b.id, type: 'SALE', qtyDelta: -take, balanceAfter: b.qtyOnHand - take, unitCostMinor: b.costMinor, refType: 'Sale', refId: controlledSale.id, actorId: pharmacist.id } });
    left -= take;
  }
  const lastTram = await prisma.controlledRegisterEntry.findFirst({ where: { branchId: branch.id, productId: tram.id }, orderBy: { createdAt: 'desc' } });
  await prisma.controlledRegisterEntry.create({
    data: { branchId: branch.id, productId: tram.id, entryType: 'DISPENSE', qtyOut: dispenseQty, balanceAfter: (lastTram?.balanceAfter ?? 0) - dispenseQty, rxNumber: rx3.rxNumber, patientId: patients[1].id, saleId: controlledSale.id, actorId: pharmacist.id },
  });
  await prisma.prescriptionItem.updateMany({ where: { prescriptionId: rx3.id }, data: { dispensedQty: dispenseQty } });
  await prisma.prescription.update({ where: { id: rx3.id }, data: { status: 'PARTIALLY_DISPENSED' } });

  // A write-off and a stock count for the reports
  const expiredBatch = await prisma.batch.findFirst({ where: { branchId: branch.id, expiryDate: { lt: today }, qtyOnHand: { gt: 0 } } });
  if (expiredBatch) {
    const updated = await prisma.batch.update({ where: { id: expiredBatch.id }, data: { qtyOnHand: 0 } });
    await prisma.stockMovement.create({ data: { branchId: branch.id, productId: expiredBatch.productId, batchId: expiredBatch.id, type: 'WRITE_OFF', qtyDelta: -expiredBatch.qtyOnHand, balanceAfter: 0, unitCostMinor: expiredBatch.costMinor, reason: 'EXPIRED: found during monthly check', actorId: clerk.id, createdAt: days(-3) } });
  }
  const count = await prisma.stockCount.create({
    data: {
      branchId: branch.id, status: 'CLOSED', startedById: clerk.id, closedAt: days(-3), notes: 'Monthly cycle count - analgesics',
      lines: { create: [{ productId: products['PARA500'].id, systemQty: 100, countedQty: 98, variance: -2 }] },
    },
  });

  await prisma.notification.create({ data: { branchId: branch.id, channel: 'SMS', toAddress: patients[0].phone!, template: 'order_ready', payload: { orderNo: 'SL-MAIN-000042' } as any, status: 'SENT', sentAt: days(-2), providerId: 'mock' } });

  const counts = {
    branches: await prisma.branch.count(), users: await prisma.user.count(), products: await prisma.product.count(),
    batches: await prisma.batch.count(), sales: await prisma.sale.count(), patients: await prisma.patient.count(),
    prescriptions: await prisma.prescription.count(), controlled: await prisma.controlledRegisterEntry.count(),
    movements: await prisma.stockMovement.count(), suppliers: await prisma.supplier.count(),
  };
  console.log('Seed complete', counts);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
