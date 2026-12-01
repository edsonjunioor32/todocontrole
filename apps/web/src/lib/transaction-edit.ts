import { closedInvoiceIds, type Api, type EditScope } from './api.ts';
import type { TransactionPatch } from './types.ts';

export async function updateTransactionWithConfirmation(
  transactions: Pick<Api['transactions'], 'update'>,
  id: string,
  patch: TransactionPatch,
  confirm: () => Promise<boolean>,
  scope?: EditScope,
): Promise<boolean> {
  try {
    await transactions.update(id, patch, scope);
  } catch (err) {
    if (!closedInvoiceIds(err)) throw err;
    if (!(await confirm())) return false;
    await transactions.update(id, { ...patch, confirmClosedInvoices: true }, scope);
  }
  return true;
}
