import { prisma } from '../db';
import { PharmacyConfig } from '../lib/settings';

/**
 * Pluggable clinical decision-support provider.
 *
 * The shipped provider uses a small, clearly-labelled sample rule set stored in the
 * database (InteractionRule, AllergyClassRule, MaxDoseRule). To connect a licensed
 * drug database, implement DrugSafetyProvider and register it with setSafetyProvider()
 * at boot - nothing else in the sale/prescription flow changes. See README "Clinical
 * data sources". Clinical checks are decision support only: a licensed pharmacist
 * must review all dispensing.
 */

export type WarningType = 'ALLERGY' | 'INTERACTION' | 'DUPLICATE_THERAPY' | 'MAX_DOSE';
export type WarningSeverity = 'MINOR' | 'MODERATE' | 'MAJOR' | 'CONTRAINDICATED';

export interface SafetyWarning {
  type: WarningType;
  severity: WarningSeverity;
  code: string;
  message: string;
  productIds: string[];
}

export interface SafetyLine {
  productId: string;
  name: string;
  activeIngredient?: string | null;
  drugClass?: string | null;
  qty: number;
  dosesPerDay?: number;
  strengthAmount?: number | null;
}

export interface SafetyContext {
  lines: SafetyLine[];
  allergies: { substance: string; severity: WarningSeverity }[];
  config: PharmacyConfig;
}

export interface DrugSafetyProvider {
  name: string;
  check(ctx: SafetyContext): Promise<SafetyWarning[]>;
}

const norm = (s?: string | null) => (s ?? '').trim().toLowerCase();

export class LocalRuleProvider implements DrugSafetyProvider {
  name = 'local-sample-rules';

  async check(ctx: SafetyContext): Promise<SafetyWarning[]> {
    const warnings: SafetyWarning[] = [];
    if (!ctx.config.safety.enabled) return warnings;
    const [interactions, allergyRules, doseRules] = await Promise.all([
      prisma.interactionRule.findMany(),
      prisma.allergyClassRule.findMany(),
      prisma.maxDoseRule.findMany(),
    ]);

    // 1. Allergy / drug-class cross-reactivity
    for (const line of ctx.lines) {
      const ing = norm(line.activeIngredient);
      const cls = norm(line.drugClass);
      for (const allergy of ctx.allergies) {
        const substance = norm(allergy.substance);
        if (!substance) continue;
        const direct = ing && (ing === substance || ing.includes(substance) || substance.includes(ing));
        const rule = allergyRules.find((r) => {
          const allergen = norm(r.allergen);
          if (!(allergen === substance || substance.includes(allergen) || allergen.includes(substance))) return false;
          const target = norm(r.matches);
          return r.matchType === 'class' ? cls.includes(target) || target.includes(cls) : ing.includes(target);
        });
        if (direct) {
          warnings.push({
            type: 'ALLERGY', severity: (allergy.severity as WarningSeverity) ?? 'MAJOR', code: 'ALLERGY_DIRECT',
            message: `Patient has a recorded allergy to "${allergy.substance}". ${line.name} contains ${line.activeIngredient}.`,
            productIds: [line.productId],
          });
        } else if (rule) {
          warnings.push({
            type: 'ALLERGY', severity: rule.severity as WarningSeverity, code: `ALLERGY_CLASS_${rule.id}`,
            message: `Cross-reactivity: patient allergic to "${allergy.substance}", ${line.name} is a ${line.drugClass}. ${rule.description}`,
            productIds: [line.productId],
          });
        }
      }
    }

    // 2. Drug-drug interactions (pairwise within the basket)
    for (let i = 0; i < ctx.lines.length; i++) {
      for (let j = i + 1; j < ctx.lines.length; j++) {
        const a = norm(ctx.lines[i].activeIngredient);
        const b = norm(ctx.lines[j].activeIngredient);
        if (!a || !b) continue;
        for (const rule of interactions) {
          const ra = norm(rule.ingredientA);
          const rb = norm(rule.ingredientB);
          const hit = (a.includes(ra) && b.includes(rb)) || (a.includes(rb) && b.includes(ra));
          if (hit) {
            warnings.push({
              type: 'INTERACTION', severity: rule.severity as WarningSeverity, code: `INTERACTION_${rule.id}`,
              message: `${ctx.lines[i].name} + ${ctx.lines[j].name}: ${rule.description}`,
              productIds: [ctx.lines[i].productId, ctx.lines[j].productId],
            });
          }
        }
      }
    }

    // 3. Duplicate therapy (same active ingredient twice in the basket)
    if (ctx.config.safety.duplicateTherapyCheck) {
      const seen = new Map<string, SafetyLine[]>();
      for (const line of ctx.lines) {
        const ing = norm(line.activeIngredient);
        if (!ing) continue;
        seen.set(ing, [...(seen.get(ing) ?? []), line]);
      }
      for (const [ing, group] of seen) {
        if (group.length > 1) {
          warnings.push({
            type: 'DUPLICATE_THERAPY', severity: 'MODERATE', code: `DUPLICATE_${ing}`,
            message: `Duplicate therapy: more than one line contains "${ing}".`,
            productIds: group.map((g) => g.productId),
          });
        }
      }
    }

    // 4. Maximum daily dose
    if (ctx.config.safety.maxDoseCheck) {
      for (const line of ctx.lines) {
        const ing = norm(line.activeIngredient);
        if (!ing) continue;
        for (const rule of doseRules) {
          if (!ing.includes(norm(rule.ingredient))) continue;
          const perUnit = line.strengthAmount ?? 0;
          const daily = line.qty * perUnit * (line.dosesPerDay ?? 0);
          if (daily > 0 && daily > rule.maxDailyDose) {
            warnings.push({
              type: 'MAX_DOSE', severity: 'MAJOR', code: `MAX_DOSE_${rule.id}`,
              message: `Maximum daily dose exceeded for ${line.name}: ${daily}${rule.unit} vs limit ${rule.maxDailyDose}${rule.unit}.`,
              productIds: [line.productId],
            });
          }
        }
      }
    }

    return warnings;
  }
}

let provider: DrugSafetyProvider = new LocalRuleProvider();
export function setSafetyProvider(p: DrugSafetyProvider) { provider = p; }
export function getSafetyProvider(): DrugSafetyProvider { return provider; }
export async function checkSafety(ctx: SafetyContext): Promise<SafetyWarning[]> { return provider.check(ctx); }

export function hasBlockingWarning(warnings: SafetyWarning[], cfg: PharmacyConfig): boolean {
  return cfg.safety.blockOnWarnings && warnings.some((w) => w.severity === 'MAJOR' || w.severity === 'CONTRAINDICATED' || w.type === 'ALLERGY');
}
