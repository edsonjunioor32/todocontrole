import { assertCents, type Cents } from './money.ts';

export type BudgetLevel = 'ok' | 'warning' | 'exceeded';

export interface BudgetStatus {
  limitCents: Cents;
  spentCents: Cents;
  remainingCents: Cents;
  /** Percentual com duas casas (ex.: 123.45). */
  percent: number;
  level: BudgetLevel;
}

export const BUDGET_WARNING_PERCENT = 80;

export function budgetStatus(limitCents: Cents, spentCents: Cents): BudgetStatus {
  assertCents(limitCents);
  assertCents(spentCents);
  const percent =
    limitCents > 0 ? Math.round((spentCents * 10000) / limitCents) / 100 : spentCents > 0 ? 100 : 0;
  const level: BudgetLevel =
    percent >= 100 ? 'exceeded' : percent >= BUDGET_WARNING_PERCENT ? 'warning' : 'ok';
  return { limitCents, spentCents, remainingCents: limitCents - spentCents, percent, level };
}

/** Qual aviso enviar agora, dado o nível atual e os níveis já avisados no mês. */
export function budgetAlertToSend(
  level: BudgetLevel,
  alreadySent: readonly BudgetLevel[],
): BudgetLevel | null {
  if (level === 'ok' || alreadySent.includes(level)) return null;
  return level;
}

/** A categoria e todas as descendentes (protege contra ciclos). */
export function categoryWithDescendants(
  rootId: string,
  categories: readonly { id: string; parentId: string | null }[],
): string[] {
  const seen = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const c of categories) {
      if (c.parentId === current && !seen.has(c.id)) {
        seen.add(c.id);
        queue.push(c.id);
      }
    }
  }
  return [...seen];
}
