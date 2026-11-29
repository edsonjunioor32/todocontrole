import {
  computeSplits,
  parseMoney,
  planInstallments,
  type InstallmentPlanItem,
  type Split,
} from '@todocontrole/core';
import type { Card, SplitShareInput } from './types.ts';

export type SplitMode = 'self' | 'person' | 'half' | 'percent' | 'custom';

export interface SplitDraft {
  mode: SplitMode;
  /** Pessoa usada em "pessoa 100%", "metade" e "percentual". */
  personId: string;
  /** Percentual digitado em pt-BR ("33,5"). */
  percent: string;
  /** Valores livres por pessoa (texto pt-BR), sem o titular: o resto fica com ele. */
  custom: Record<string, string>;
}

export const emptySplit = (): SplitDraft => ({
  mode: 'self',
  personId: '',
  percent: '',
  custom: {},
});

/** Percentual pt-BR em pontos-base inteiros ("33,33" -> 3333). */
export function parsePercentBp(text: string): number | null {
  const cents = parseMoney(text.replace('%', ''));
  if (cents === null || cents < 0 || cents > 10000) return null;
  return cents;
}

export type SharesResult = { ok: true; shares: SplitShareInput[] } | { ok: false; error: string };

/** Converte o rascunho do formulário nos `splits` aceitos pela API. */
export function buildShares(d: SplitDraft): SharesResult {
  switch (d.mode) {
    case 'self':
      return { ok: true, shares: [] };
    case 'person':
    case 'half': {
      if (!d.personId) return { ok: false, error: 'Escolha a pessoa da divisão' };
      return {
        ok: true,
        shares: [{ personId: d.personId, percent: d.mode === 'half' ? 50 : 100 }],
      };
    }
    case 'percent': {
      if (!d.personId) return { ok: false, error: 'Escolha a pessoa da divisão' };
      const bp = parsePercentBp(d.percent);
      if (bp === null) return { ok: false, error: 'Percentual inválido (0 a 100)' };
      return { ok: true, shares: [{ personId: d.personId, percent: bp / 100 }] };
    }
    case 'custom': {
      const shares: SplitShareInput[] = [];
      for (const [personId, text] of Object.entries(d.custom)) {
        if (!text.trim()) continue;
        const v = parseMoney(text);
        if (v === null || v < 0) return { ok: false, error: 'Valor de divisão inválido' };
        if (v > 0) shares.push({ personId, amountCents: v });
      }
      return { ok: true, shares };
    }
  }
}

export type PreviewResult = { ok: true; splits: Split[] } | { ok: false; error: string };

/** Prévia exata dos splits, calculada pelo core (resto dos centavos vai ao titular). */
export function previewSplits(
  totalCents: number | null,
  selfId: string,
  draft: SplitDraft,
): PreviewResult {
  if (totalCents === null || totalCents <= 0) return { ok: false, error: 'Informe o valor' };
  const built = buildShares(draft);
  if (!built.ok) return built;
  try {
    return { ok: true, splits: computeSplits(totalCents, selfId, built.shares) };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof RangeError && /excede/.test(err.message)
          ? 'A soma da divisão passa do total'
          : 'Divisão inválida',
    };
  }
}

export function previewInstallments(
  totalCents: number | null,
  count: number,
  date: string,
  card: Card | undefined,
): InstallmentPlanItem[] {
  if (totalCents === null || totalCents <= 0 || !Number.isInteger(count) || count < 1) return [];
  if (count > 120) return [];
  try {
    return planInstallments({
      totalCents,
      count,
      firstDate: date,
      card: card ? { closingDay: card.closingDay, dueDay: card.dueDay } : undefined,
    });
  } catch {
    return [];
  }
}

/** Rascunho a partir dos splits já gravados (para edição). */
export function draftFromSplits(
  splits: readonly { personId: string; amountCents: number }[],
  selfId: string,
  formatCents: (c: number) => string,
): SplitDraft {
  const others = splits.filter((s) => s.personId !== selfId && s.amountCents !== 0);
  if (others.length === 0) return emptySplit();
  const custom: Record<string, string> = {};
  for (const s of others) custom[s.personId] = formatCents(Math.abs(s.amountCents));
  return { mode: 'custom', personId: others[0]?.personId ?? '', percent: '', custom };
}
