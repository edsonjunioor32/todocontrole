import { toSaoPauloDate } from '@todocontrole/core';
import { and, eq, isNull, lt } from 'drizzle-orm';
import cron from 'node-cron';
import type { DB } from './db/client.ts';
import { drafts, invoices } from './db/schema.ts';
import type { Logger } from './lib/logger.ts';
import { closeInvoice } from './services/finance.ts';
import { purgeOldMessages } from './telegram/bot.ts';

/** Rotina diária: fecha faturas vencidas no ciclo, expira rascunhos e apaga texto bruto > 90 dias. */
export function runDaily(db: DB, ownerId: string, now: Date, logger: Logger) {
  const today = toSaoPauloDate(now);
  const toClose = db
    .select({ id: invoices.id })
    .from(invoices)
    .where(
      and(
        eq(invoices.ownerId, ownerId),
        eq(invoices.status, 'open'),
        lt(invoices.closingDate, today),
        isNull(invoices.deletedAt),
      ),
    )
    .all();
  for (const inv of toClose) closeInvoice(db, ownerId, inv.id, today, 'cron');
  const expired = db
    .update(drafts)
    .set({ status: 'expired' })
    .where(and(eq(drafts.status, 'pending'), lt(drafts.expiresAt, now.toISOString())))
    .run().changes;
  const purged = purgeOldMessages(db, now);
  logger.info('cron.daily', { closed: toClose.length, expired, purged });
  return { closed: toClose.length, expired, purged };
}

export function startCron(db: DB, ownerId: string, logger: Logger): () => void {
  const task = cron.schedule(
    '0 9 * * *',
    () => {
      try {
        runDaily(db, ownerId, new Date(), logger);
      } catch (err) {
        logger.error('cron.daily_failed', { error: err instanceof Error ? err.name : 'unknown' });
      }
    },
    { timezone: 'America/Sao_Paulo' },
  );
  return () => {
    void task.stop();
  };
}
