export function normalizeAlias(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(
        (cur[j - 1] as number) + 1,
        (prev[j] as number) + 1,
        (prev[j - 1] as number) + cost,
      );
    }
    prev = cur;
  }
  return prev[b.length] as number;
}

export interface AliasCandidate {
  entityId: string;
  alias: string;
}

export type AliasResolution =
  | { status: 'match'; entityId: string; score: number }
  | { status: 'ambiguous'; options: string[] }
  | { status: 'none' };

function similarity(hint: string, alias: string): number {
  if (alias.startsWith(hint) || alias.split(' ').includes(hint)) return 0.9;
  const max = Math.max(hint.length, alias.length);
  return 1 - levenshtein(hint, alias) / max;
}

/**
 * Resolve uma pista por apelido: exato normalizado, depois fuzzy.
 * Mais de uma entidade empatada acima do limiar → ambíguo.
 */
export function resolveAlias(
  hint: string,
  candidates: readonly AliasCandidate[],
  opts: { threshold?: number; margin?: number } = {},
): AliasResolution {
  const threshold = opts.threshold ?? 0.75;
  const margin = opts.margin ?? 0.05;
  const h = normalizeAlias(hint);
  if (!h) return { status: 'none' };

  const best = new Map<string, number>();
  for (const c of candidates) {
    const a = normalizeAlias(c.alias);
    const score = a === h ? 1 : similarity(h, a);
    if (score >= threshold && score > (best.get(c.entityId) ?? -1)) best.set(c.entityId, score);
  }
  const ranked = [...best.entries()].sort((x, y) => y[1] - x[1]);
  const top = ranked[0];
  if (!top) return { status: 'none' };
  const tied = ranked.filter(([, s]) => top[1] - s <= margin);
  if (tied.length > 1) return { status: 'ambiguous', options: tied.map(([id]) => id) };
  return { status: 'match', entityId: top[0], score: top[1] };
}
