import {
  addDays,
  budgetAlertToSend,
  formatBRL,
  normalizeAlias,
  parseISODate,
  type BudgetLevel,
} from '@todocontrole/core';
import { and, eq, isNull, like } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import {
  aliases,
  cards,
  channelConnections,
  notificationLog,
  settings,
  transactions,
} from '../db/schema.ts';
import type { Logger } from '../lib/logger.ts';
import { newId } from '../lib/util.ts';
import type { TelegramClient } from '../telegram/client.ts';
import { dashboardSummary } from './insights.ts';
import { budgetsStatus } from './planning.ts';

const br = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/');

export function summaryText(db: DB, ownerId: string, today: string, title?: string): string {
  const month = today.slice(0, 7);
  const s = dashboardSummary(db, ownerId, month, today);
  const lines = [
    title ?? `Resumo de ${month}`,
    `Gasto do titular no mês: ${formatBRL(s.selfSpendCents)}`,
    `Faturas abertas: ${formatBRL(s.openInvoicesTotal.totalCents)} (sua parte ${formatBRL(s.openInvoicesTotal.ownerCents)}, terceiros ${formatBRL(s.openInvoicesTotal.thirdPartyCents)})`,
    ...s.accounts.map(
      (a) =>
        `Saldo ${a.name}: ${formatBRL(a.balanceCents)} (previsto ${formatBRL(a.projectedCents)})`,
    ),
    `Próximo mês (${s.nextMonth.month}): ${formatBRL(s.nextMonth.totalCents)} (sua parte ${formatBRL(s.nextMonth.ownerCents)})`,
  ];
  const due = s.duePerPerson.filter((p) => p.totalCents > 0);
  if (due.length > 0)
    lines.push(`A receber: ${due.map((p) => `${p.name} ${formatBRL(p.totalCents)}`).join(', ')}`);
  return lines.join('\n');
}

export function invoicesText(db: DB, ownerId: string, today: string, cardHint?: string): string {
  const s = dashboardSummary(db, ownerId, today.slice(0, 7), today);
  let list = s.openInvoices;
  if (cardHint) {
    const hint = normalizeAlias(cardHint);
    const all = db
      .select({ id: cards.id, name: cards.name })
      .from(cards)
      .where(and(eq(cards.ownerId, ownerId), isNull(cards.deletedAt)))
      .all();
    const byAlias = db
      .select({ id: aliases.entityId })
      .from(aliases)
      .where(
        and(
          eq(aliases.ownerId, ownerId),
          eq(aliases.entityType, 'card'),
          eq(aliases.aliasNormalized, hint),
          isNull(aliases.deletedAt),
        ),
      )
      .all()
      .map((a) => a.id);
    const ids = new Set([
      ...byAlias,
      ...all.filter((c) => normalizeAlias(c.name).includes(hint)).map((c) => c.id),
    ]);
    if (ids.size === 0) return `Não encontrei o cartão "${cardHint}".`;
    list = list.filter((i) => ids.has(i.cardId));
  }
  if (list.length === 0) return 'Nenhuma fatura aberta.';
  return list
    .map(
      (i) =>
        `${i.cardName} ${i.referenceMonth} (vence ${br(i.dueDate)}): ${formatBRL(i.payableCents)} — sua parte ${formatBRL(i.ownerCents)}, terceiros ${formatBRL(i.thirdPartyCents)}`,
    )
    .join('\n');
}

export function budgetsText(db: DB, ownerId: string, today: string): string {
  const month = today.slice(0, 7);
  const rows = budgetsStatus(db, ownerId, month);
  if (rows.length === 0) return `Nenhum orçamento para ${month}.`;
  return rows
    .map(
      (b) =>
        `${b.categoryName}: ${Math.round(b.percent)}% (${formatBRL(b.spentCents)} de ${formatBRL(b.limitCents)})`,
    )
    .join('\n');
}

export function todayText(db: DB, ownerId: string, today: string): string {
  const rows = db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.ownerId, ownerId),
        eq(transactions.date, today),
        isNull(transactions.deletedAt),
      ),
    )
    .all();
  if (rows.length === 0) return 'Nada para hoje.';
  return [
    `Hoje (${br(today)}):`,
    ...rows.map(
      (t) =>
        `• ${t.description} ${formatBRL(t.amountCents)}${t.status === 'pending' ? ' (pendente)' : ''}`,
    ),
  ].join('\n');
}

function activeChats(db: DB, ownerId: string): string[] {
  return db
    .select({ chat: channelConnections.externalId })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.ownerId, ownerId),
        eq(channelConnections.channel, 'telegram'),
        eq(channelConnections.status, 'active'),
        isNull(channelConnections.deletedAt),
      ),
    )
    .all()
    .map((r) => r.chat);
}

/** Marca um aviso como enviado. Retorna false se já tinha sido enviado. */
function once(db: DB, ownerId: string, kind: string, key: string): boolean {
  return (
    db
      .insert(notificationLog)
      .values({ id: newId(), ownerId, kind, key })
      .onConflictDoNothing()
      .run().changes === 1
  );
}

function sentLevels(db: DB, ownerId: string, prefix: string): BudgetLevel[] {
  return db
    .select({ key: notificationLog.key })
    .from(notificationLog)
    .where(
      and(
        eq(notificationLog.ownerId, ownerId),
        eq(notificationLog.kind, 'budget'),
        like(notificationLog.key, `${prefix}:%`),
      ),
    )
    .all()
    .map((r) => r.key.slice(prefix.length + 1) as BudgetLevel);
}

/** Avisos do cron: vencimentos D-1, orçamento 80%/100% e resumo semanal (segunda). */
export async function runNotifications(
  db: DB,
  ownerId: string,
  today: string,
  telegram: TelegramClient,
  logger: Logger,
): Promise<{ sent: number }> {
  const chats = activeChats(db, ownerId);
  if (chats.length === 0) return { sent: 0 };
  const messages: string[] = [];
  const tomorrow = addDays(today, 1);

  const dueLines: string[] = [];
  const pendings = db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.ownerId, ownerId),
        eq(transactions.date, tomorrow),
        eq(transactions.status, 'pending'),
        isNull(transactions.cardId),
        isNull(transactions.deletedAt),
      ),
    )
    .all();
  for (const t of pendings) {
    if (once(db, ownerId, 'due', `tx:${t.id}:${t.date}`))
      dueLines.push(
        `Amanhã vence: ${t.description} — ${formatBRL(t.amountCents)}${t.estimated ? ' (estimado)' : ''}`,
      );
  }
  const s = dashboardSummary(db, ownerId, today.slice(0, 7), today);
  for (const inv of s.openInvoices) {
    if (
      inv.dueDate === tomorrow &&
      inv.payableCents > 0 &&
      once(db, ownerId, 'due', `invoice:${inv.invoiceId}`)
    )
      dueLines.push(
        `Amanhã vence a fatura ${inv.cardName} — ${formatBRL(inv.payableCents)} (sua parte ${formatBRL(inv.ownerCents)})`,
      );
  }
  if (dueLines.length > 0) messages.push(dueLines.join('\n'));

  const budgetLines: string[] = [];
  for (const b of budgetsStatus(db, ownerId, today.slice(0, 7))) {
    const prefix = `${b.categoryId}:${b.month}`;
    const level = budgetAlertToSend(b.level, sentLevels(db, ownerId, prefix));
    if (!level) continue;
    once(db, ownerId, 'budget', `${prefix}:${level}`);
    if (level === 'exceeded') once(db, ownerId, 'budget', `${prefix}:warning`);
    const money = `${formatBRL(b.spentCents)} de ${formatBRL(b.limitCents)}`;
    budgetLines.push(
      level === 'exceeded'
        ? `Orçamento de ${b.categoryName} estourou: ${Math.round(b.percent)}% (${money})`
        : `Orçamento de ${b.categoryName} em ${Math.round(b.percent)}% (${money})`,
    );
  }
  if (budgetLines.length > 0) messages.push(budgetLines.join('\n'));

  const { year, month, day } = parseISODate(today);
  const monday = new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 1;
  const pref = db
    .select({ weekly: settings.weeklySummary })
    .from(settings)
    .where(eq(settings.ownerId, ownerId))
    .get();
  if (monday && (pref?.weekly ?? true) && once(db, ownerId, 'weekly', today))
    messages.push(summaryText(db, ownerId, today, 'Resumo semanal'));

  let sent = 0;
  for (const chat of chats) {
    for (const text of messages) {
      try {
        await telegram.sendMessage(chat, text);
        sent += 1;
      } catch (err) {
        logger.error('notify.send_failed', { error: err instanceof Error ? err.name : 'unknown' });
      }
    }
  }
  return { sent };
}
