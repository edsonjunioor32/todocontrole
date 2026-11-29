import type { Refs } from '../src/lib/refs.ts';

const self = { id: 'me', name: 'Edson', isSelf: true, pixKey: null, defaultCardId: null };

export const refs: Refs = {
  accounts: [
    {
      id: 'acc1',
      name: 'Nubank conta',
      type: 'checking',
      openingBalanceCents: 0,
      color: null,
      archived: false,
    },
  ],
  cards: [
    {
      id: 'card1',
      name: 'Itaú Visa',
      brand: 'Visa',
      limitCents: 500000,
      closingDay: 5,
      dueDay: 12,
      paymentAccountId: null,
      color: null,
      archived: false,
    },
  ],
  categories: [
    {
      id: 'cat1',
      name: 'Mercado',
      parentId: null,
      kind: 'expense',
      icon: null,
      color: null,
      budgetAlerts: true,
    },
    {
      id: 'cat2',
      name: 'Lazer',
      parentId: null,
      kind: 'expense',
      icon: null,
      color: null,
      budgetAlerts: true,
    },
  ],
  people: [self, { id: 'ana', name: 'Ana', isSelf: false, pixKey: null, defaultCardId: null }],
  self,
};
