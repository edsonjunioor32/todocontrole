import type { Receivable } from './types.ts';

/** Quanto cada pessoa ainda deve (recebíveis não quitados). */
export function owedByPerson(receivables: readonly Receivable[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of receivables) {
    const rest = r.amountCents - r.receivedCents;
    if (rest <= 0) continue;
    map.set(r.personId, (map.get(r.personId) ?? 0) + rest);
  }
  return map;
}
