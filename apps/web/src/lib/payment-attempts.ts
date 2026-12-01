import { newClientId } from './format.ts';

type Payment = { amountCents: number; date?: string; accountId?: string };

export function createPaymentSubmitter<T extends Payment>(
  pay: (id: string, payment: T, key: string) => Promise<unknown>,
) {
  const unresolved = new Map<string, string>();

  return async (id: string, payment: T) => {
    const fingerprint = JSON.stringify([id, payment.amountCents, payment.date, payment.accountId]);
    const key = unresolved.get(fingerprint) ?? newClientId();
    // Uma falha de comunicação pode ocorrer depois que o servidor registrou o pagamento.
    unresolved.set(fingerprint, key);
    await pay(id, payment, key);
    unresolved.delete(fingerprint);
  };
}
