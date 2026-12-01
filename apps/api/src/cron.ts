import { toSaoPauloDate } from '@todocontrole/core';
import { and, eq, isNull, lt } from 'drizzle-orm';
import cron from 'node-cron';
import type { DB } from './db/client.ts';
import { drafts, invoices } from './db/schema.ts';
import type { Logger } from './lib/logger.ts';
import { closeInvoice } from './services/finance.ts';
import { runNotifications as notify } from './services/notifications.ts';
import { runRecurrences } from './services/planning.ts';
import { purgeOldMessages } from './telegram/bot.ts';
import type { TelegramClient } from './telegram/client.ts';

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
  const { created: recurrences, failures } = runRecurrences(db, ownerId, today, 'cron');
  for (const failure of failures) logger.error('cron.recurrence_failed', failure);
  logger.info('cron.daily', { closed: toClose.length, expired, purged, recurrences });
  return { closed: toClose.length, expired, purged, recurrences };
}

/** Avisos pelo Telegram (D-1, orçamento, resumo semanal). */
export function runNotifications(
  db: DB,
  ownerId: string,
  now: Date,
  telegram: TelegramClient,
  logger: Logger,
) {
  return notify(db, ownerId, toSaoPauloDate(now), telegram, logger);
}

export function startCron(
  db: DB,
  ownerId: string,
  logger: Logger,
  telegram: TelegramClient,
): () => void {
  const task = cron.schedule(
    '0 9 * * *',
    async () => {
      const now = new Date();
      try {
        runDaily(db, ownerId, now, logger);
      } catch (err) {
        logger.error('cron.daily_failed', { error: err instanceof Error ? err.name : 'unknown' });
      }
      try {
        await runNotifications(db, ownerId, now, telegram, logger);
      } catch (err) {
        logger.error('cron.notifications_failed', {
          error: err instanceof Error ? err.name : 'unknown',
        });
      }
    },
    { timezone: 'America/Sao_Paulo' },
  );
  return () => {
    void task.stop();
  };
}
