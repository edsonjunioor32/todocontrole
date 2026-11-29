import type { Api } from './api.ts';
import type { Account, Card, Category, Person } from './types.ts';

export interface Refs {
  accounts: Account[];
  cards: Card[];
  categories: Category[];
  people: Person[];
  self: Person;
}

/** Cadastros usados por quase todas as telas. */
export async function loadRefs(api: Api): Promise<Refs> {
  const [accounts, cards, categories, people] = await Promise.all([
    api.accounts.list(),
    api.cards.list(),
    api.categories.list(),
    api.people.list(),
  ]);
  const self = people.find((p) => p.isSelf);
  if (!self) throw new Error('Titular não encontrado na API');
  return { accounts, cards, categories, people, self };
}

export function nameOf(list: readonly { id: string; name: string }[], id: string | null): string {
  if (!id) return '—';
  return list.find((x) => x.id === id)?.name ?? '—';
}
