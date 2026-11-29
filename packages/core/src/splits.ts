import { assertCents, type Cents } from './money.ts';

export interface SplitShare {
  personId: string;
  percent?: number;
  amountCents?: Cents;
}

export interface Split {
  personId: string;
  amountCents: Cents;
}

/**
 * Calcula splits com soma exata. Valores fixos primeiro, depois percentuais
 * (arredondados para baixo); o resto vai para o titular.
 */
export function computeSplits(
  totalCents: Cents,
  ownerId: string,
  shares: readonly SplitShare[],
): Split[] {
  assertCents(totalCents);
  const sign = totalCents < 0 ? -1 : 1;
  const abs = Math.abs(totalCents);
  const acc = new Map<string, number>();
  const add = (id: string, v: number) => acc.set(id, (acc.get(id) ?? 0) + v);

  const fixed = shares.filter((s) => s.amountCents !== undefined);
  const pct = shares.filter((s) => s.amountCents === undefined);

  for (const s of fixed) {
    const v = assertCents(s.amountCents as number);
    if (v < 0) throw new RangeError('Valor de split negativo');
    add(s.personId, v);
  }
  for (const s of pct) {
    if (s.percent === undefined)
      throw new RangeError(`Split sem valor nem percentual: ${s.personId}`);
    if (!(s.percent >= 0 && s.percent <= 100))
      throw new RangeError(`Percentual inválido: ${s.percent}`);
    const bp = Math.round(s.percent * 100); // pontos-base, inteiro
    add(s.personId, Math.floor((abs * bp) / 10000));
  }

  let allocated = 0;
  for (const v of acc.values()) allocated += v;
  if (allocated > abs) throw new RangeError('A soma dos splits excede o total');
  const rest = abs - allocated;
  if (rest > 0) add(ownerId, rest);

  const result: Split[] = [];
  for (const [personId, v] of acc) {
    if (v !== 0) result.push({ personId, amountCents: sign * v === 0 ? 0 : sign * v });
  }
  if (result.length === 0) result.push({ personId: ownerId, amountCents: 0 });
  assertSplitsSum(totalCents, result);
  return result;
}

export function assertSplitsSum(totalCents: Cents, splits: readonly Split[]): void {
  let s = 0;
  for (const x of splits) s += assertCents(x.amountCents);
  if (s !== totalCents)
    throw new RangeError(`Soma dos splits (${s}) difere do total (${totalCents})`);
}
