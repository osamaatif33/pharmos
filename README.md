# PharmOS

Pharmacy management for independent pharmacies and small chains: point of sale, batch/expiry
inventory, prescriptions, controlled-substance register, patients, purchasing, reporting and
compliance logging in one system.

**Clinical checks are decision support only. A licensed pharmacist must review all dispensing.**
The software supports a pharmacist; it never replaces one.

- Bilingual UI (Arabic RTL + English), built so a new language is one JSON file.
- Global by configuration: currency (and its minor-unit exponent), tax rate and whether prices
  include tax, date format, timezone, payment methods, prescription validity, data-retention
  period and clinical-safety switches all live in Settings. No country's law is hard-coded.
- Installable PWA with an offline sales queue.

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Frontend | React + TypeScript + Vite | Fast dev loop, small bundle, no UI framework lock-in |
| Backend | Node + Express + TypeScript | Straightforward REST surface, easy to audit |
| Data | PostgreSQL + Prisma | Transactions and constraints for stock and money correctness |
| Auth | JWT access (15 min) + rotating refresh tokens, optional TOTP 2FA | Short-lived access tokens, revocable sessions |
| API docs | OpenAPI 3 at `/api/v1/openapi.json` | Machine-readable contract for integrators |

## Quick start

```bash
cp .env.example .env          # set DATABASE_URL + secrets
npm install
npx prisma db push            # create the schema
npm run seed                  # demo data: 39 products, 121 sales, 8 patients, 3 prescriptions
npm run dev                   # API on :4000
npm run web:dev               # UI on :5173 (proxies /api to :4000)
```

Or with Docker: `docker compose up --build` (API + UI on http://localhost:4000).

Demo accounts created by the seed:

| Role | Email | Password |
| --- | --- | --- |
| Owner | owner@pharmos.app | Owner#12345 |
| Pharmacist | pharmacist@pharmos.app | Pharma#12345 |
| Cashier | cashier@pharmos.app | Cashier#12345 |
| Inventory clerk | inventory@pharmos.app | Stock#12345 |

**Change these before using real data.**

## Architecture

```
React SPA (web/)  ──HTTP/JSON──▶  Express API (src/)
   │  i18n ar/en                     ├─ routes/      auth, catalog, inventory, sales, prescriptions,
   │  offline queue (IndexedDB)      │               patients, controlled, purchasing, reports,
   │  service worker                 │               notifications, admin
   ▼                                 ├─ services/    fefo, pricing, safety provider, numbering, stock, notifications
 PWA shell                           ├─ lib/         money, permissions, settings, audit, auth, export
                                     └─ middleware/  auth, error, validation
                                          │
                                          ▼
                                   PostgreSQL (Prisma schema)
```

Money is always an integer in minor units; the currency exponent comes from settings, so JPY
(0 decimals) and KWD (3) work without code changes.

### Data model (ERD)

```mermaid
erDiagram
  Branch ||--o{ User : employs
  Branch ||--o{ Product : catalogs
  Branch ||--o{ Batch : stocks
  Product ||--o{ Batch : "has batches"
  Batch ||--o{ SaleItemBatch : "allocated from"
  Sale ||--o{ SaleItem : contains
  SaleItem ||--o{ SaleItemBatch : "FEFO split"
  Sale ||--o{ Payment : "paid by"
  Sale ||--o| Delivery : "delivered by"
  Sale ||--o{ SaleReturn : refunded
  Sale ||--o{ SafetyOverride : "approved overrides"
  Patient ||--o{ Sale : buys
  Patient ||--o{ PatientAllergy : has
  Patient ||--o{ PatientChronicMed : takes
  Patient ||--o{ Prescription : holds
  Prescription ||--o{ PrescriptionItem : lists
  Prescription ||--o{ PrescriptionEvent : "status history"
  Prescription ||--o{ Sale : "dispensed by"
  Product ||--o{ ControlledRegisterEntry : "tracked in"
  Product ||--o{ StockMovement : "moves via"
  Supplier ||--o{ PurchaseOrder : receives
  PurchaseOrder ||--o{ PurchaseOrderItem : lists
  PurchaseOrder ||--o{ GoodsReceipt : "received as"
  GoodsReceipt ||--o{ GoodsReceiptItem : creates
  Branch ||--o{ AuditLog : records
```

Invariants enforced in code and covered by tests:

- Every quantity change writes a `StockMovement` row; the ledger is append-only.
- Stock leaves in FEFO order (earliest expiry first); expired batches are never allocated and a
  shortfall is returned as an error instead of overselling.
- A sale containing a prescription-only product requires a `VERIFIED` prescription covering the
  quantity being sold.
- A blocking safety warning stops the sale until a pharmacist records a reason, stored in
  `SafetyOverride` and in the audit log.
- Controlled substances write `ControlledRegisterEntry` rows with a running balance; there is no
  update or delete path for them.

## API overview

Full contract: `GET /api/v1/openapi.json`.

| Area | Endpoints |
| --- | --- |
| Auth | `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/2fa/*` (incl. recovery codes), `GET /auth/me` |
| Catalog | `GET/POST /catalog/products`, `PATCH /catalog/products/:id`, `GET /catalog/products/barcode/:code` |
| Inventory | `/inventory/batches`, `/receive`, `/adjust`, `/write-off`, `/supplier-return`, `/alerts`, `/movements`, `/counts` |
| POS | `POST /sales`, `POST /sales/check`, `/sales/:id/returns`, `/sales/:id/void`, `/sales/holds`, `/sales/cash-sessions/*` |
| Prescriptions | `/prescriptions`, `/prescriptions/:id/verify`, `/prescriptions/:id/cancel`, `/doctors` |
| Patients | `/patients`, `/patients/:id/allergies`, `/chronic`, `/export`, `DELETE /patients/:id` (erasure) |
| Purchasing | `/purchasing/suppliers`, `/reorder-suggestions`, `/purchase-orders`, `/purchase-orders/:id/receive` |
| Reports | `/reports/sales-summary`, `top-movers`, `slow-movers`, `stock-valuation`, `expiry-loss`, `cashiers`, `tax`, `insurance-claims`, `controlled-register` (`?format=json|csv|pdf`) |
| Admin | `/users`, `/branches`, `/settings/config`, `/settings/profiles`, `/audit` |
| Transfers | `POST /inventory/transfers`, `GET /inventory/transfers` |
| Insurance | `POST /insurance/claims`, `GET /insurance/claims`, `GET /insurance/pending`, `PATCH /insurance/claims/:id` |

Every protected route checks a permission on the server (`src/lib/permissions.ts`), not only in the UI.


## Live demo

<https://pharmos-ho9i.onrender.com> runs this repo on Render's free tier with a Neon Postgres
database. It is a **demo**: sample data only, not for real pharmacy use. The app shows a red DEMO
banner whenever it runs on Render (`RENDER=true`) or `DEMO_MODE=true`; set `DEMO_MODE=false` on a
real deployment.

Deploying your own: create a Postgres (Neon/Supabase/RDS), set `DATABASE_URL` plus
`JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`, then `docker compose up --build` or use the
`Dockerfile` on any container host. On first boot the entrypoint applies the schema and seeds demo
data only when the database is empty.

## Security and privacy

- Passwords hashed with bcrypt. Access tokens 15 minutes; refresh tokens stored hashed, rotated on
  use and revocable (logout, password change, admin reset). Login lockout after 8 failed attempts.
  Optional TOTP second factor.
- Audit log covers logins, sales, dispensing, stock changes, price changes, overrides and settings
  changes, with before/after values. Health data (allergies, dates of birth, notes, contact
  details) is redacted before it reaches the audit log.
- Patient records are role-scoped: cashiers see contact details and allergies (needed for safety),
  clinical detail is limited to pharmacists and owners.
- Data export (`GET /patients/:id/export`) and erasure (`DELETE /patients/:id`, scrubs identifiers
  and keeps the financial trail) are built in.
- Run behind TLS and encrypt volumes at rest. The app never logs request bodies.

### What the owner must verify with local regulators

This build deliberately encodes no country's law. Before going live, confirm:

1. Pharmacy licence, pharmacist-in-charge registration and display requirements.
2. Record-retention periods for prescriptions, controlled drugs and patient data (Settings →
   retention days).
3. Controlled-substance rules: schedules, prescription validity, witness requirements, reporting.
4. Receipt/tax requirements: VAT number on receipts, fiscal printing or e-invoicing mandates.
5. Patient-consent wording and privacy notice (GDPR/HIPAA-style obligations where they apply).
6. Any mandatory integration (national health insurance, e-prescription gateways).

## Clinical decision support

The shipped provider (`src/services/safety.ts`, `LocalRuleProvider`) reads a small, clearly
labelled **sample** rule set from the database: `AllergyClassRule`, `InteractionRule`,
`MaxDoseRule`. It is not a licensed drug database.

To connect a licensed source (DrugBank, RxNorm/openFDA, BNF, a national formulary):

```ts
import { setSafetyProvider, DrugSafetyProvider } from './services/safety';

class LicensedProvider implements DrugSafetyProvider {
  name = 'licensed-db';
  async check(ctx) {
    const hits = await myVendorClient.check(ctx.lines, ctx.allergies);
    return hits.map((h) => ({ type: 'INTERACTION', severity: h.severity, code: h.id, message: h.text, productIds: h.productIds }));
  }
}
setSafetyProvider(new LicensedProvider());
```

Nothing else changes: the sale and prescription flows call `checkSafety()` and block on
`MAJOR`/`CONTRAINDICATED`/allergy warnings until a pharmacist overrides with a logged reason.

## Notifications

`src/services/notifications.ts` defines the provider interface with a mock provider (records what
would be sent, no external calls) and an `HttpGatewayProvider` shape for Twilio / WhatsApp Cloud
API / a local SMS aggregator. Templates: `order_ready`, `refill_reminder`, `delivery_update`.
Reminders are only queued for patients who recorded data-processing consent.

## Localisation

`web/src/locales/*.json` are auto-discovered: drop `fr.json` with the same keys and French appears
in the language switcher with no code change. Document direction follows the locale
(`LOCALE_META`), so RTL mirrors automatically.

## Backups and restore

```bash
# nightly logical backup
pg_dump --format=custom --file=pharmos-$(date +%F).dump "$DATABASE_URL"

# restore into an empty database
pg_restore --clean --if-exists --dbname="$DATABASE_URL" pharmos-2026-12-17.dump
```

Keep at least 30 daily backups off the application host, test a restore quarterly, and keep the
secrets in a password manager (they are not in the database backup).

## Tests

```bash
npm test                                                    # unit + API integration
npx tsc --noEmit && npx tsc --noEmit -p web/tsconfig.json    # type-check server + web
```

`docs/ci.yml` is the GitHub Actions workflow (Postgres service, type-check, tests, both builds).
Copy it to `.github/workflows/ci.yml` to activate it.

## Known limitations

- Arabic PDF export shapes Arabic with a bundled Noto Sans Arabic font (`assets/fonts`). Mixed
  Latin/Arabic lines inside one cell can still wrap awkwardly; CSV/JSON exports are language-neutral.
- 2FA is TOTP with ten single-use recovery codes; there is no SMS fallback.
- Insurance claims are submitted through a mock payer adapter (`src/routes/insurance.ts`,
  `setClaimAdapter`); connecting a real payer means implementing `submit()`.
- Branch-to-branch transfers are owner-only and complete immediately (no in-transit state).
- The offline queue replays sales when the connection returns. It assumes stock was reserved at
  capture time; if that stock sold meanwhile the replay fails loudly instead of overselling.
- Single-tenant per deployment: one pharmacy organisation with multiple branches.
- Insurance is a coverage percentage per sale; claim submission to a payer is out of scope.
- Branch-to-branch transfers exist in the ledger (`TRANSFER_OUT`/`TRANSFER_IN`) but the UI flow is
  not built yet.
