import {
  formatBRL,
  nextMonthKey,
  normalizeAlias,
  resolveAlias,
  toSaoPauloDate,
  type AliasCandidate,
  type Extraction,
  type TransactionInputT,
} from '@todocontrole/core';
import { and, desc, eq, gt, isNull, like } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client.ts';
import {
  accounts,
  aliases,
  cards,
  categories,
  channelConnections,
  drafts,
  inboundMessages,
  invoices,
  pairingCodes,
  people,
  receivables,
  transactionSplits,
  transactions,
} from '../db/schema.ts';
import type { LLMProvider } from '../llm/provider.ts';
import { extractMessage } from '../llm/provider.ts';
import type { Logger } from '../lib/logger.ts';
import { RateLimiter } from '../lib/rate-limit.ts';
import { audit, newId, nowIso, safeEqual, sha256 } from '../lib/util.ts';
import { createTransaction, getSelfPerson, softDeleteTransactions } from '../services/finance.ts';
import { budgetsText, invoicesText, summaryText, todayText } from '../services/notifications.ts';
import type { InlineButton, TelegramClient } from './client.ts';

export const TelegramUpdate = z.object({
  update_id: z.number().int(),
  message: z
    .object({
      message_id: z.number().int(),
      chat: z.object({ id: z.number().int() }),
      text: z.string().max(4096).optional(),
    })
    .optional(),
  callback_query: z
    .object({
      id: z.string(),
      data: z.string().max(64).optional(),
      message: z.object({ chat: z.object({ id: z.number().int() }) }).optional(),
    })
    .optional(),
});
export type TelegramUpdateT = z.infer<typeof TelegramUpdate>;

const REFUSAL = 'Este bot é privado.';
const HELP =
  'Não entendi. Exemplos:\n• mercado 230 nubank metade esposa\n• uber 23,90\n• tênis 600 em 3x no xp pra mãe\n• salário 5000 itaú\nComandos: /resumo /fatura [cartão] /orcamento /hoje /proximo /devendo /saldo /desfazer';
const PAIRING_MAX_ATTEMPTS = 5;
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

interface Option {
  id: string;
  label: string;
  kind?: 'card' | 'account';
}
interface Choice {
  field: 'payment' | 'person';
  index?: number;
  options: Option[];
}
interface DraftPayload {
  extraction: Extraction;
  payment: { kind: 'card' | 'account'; id: string; label: string } | null;
  people: ({ id: string; label: string; percent: number } | null)[];
  categoryId: string | null;
  choices: Choice[];
  createdIds?: string[];
}

export interface BotDeps {
  db: DB;
  ownerId: string;
  telegram: TelegramClient;
  llm: LLMProvider | null;
  logger: Logger;
  now: () => Date;
}

export class TelegramBot {
  private readonly deps: BotDeps;
  private readonly pairingLimiter = new RateLimiter(10, 10 * 60 * 1000);

  constructor(deps: BotDeps) {
    this.deps = deps;
  }

  private get db() {
    return this.deps.db;
  }

  private today(): string {
    return toSaoPauloDate(this.deps.now());
  }

  /** Processa um update. Retorna 'duplicate' se o update_id já foi visto. */
  async handle(update: TelegramUpdateT): Promise<'ok' | 'duplicate' | 'refused' | 'ignored'> {
    const chatId = String(update.message?.chat.id ?? update.callback_query?.message?.chat.id ?? '');
    if (!chatId) return 'ignored';

    const now = this.deps.now();
    const inserted = this.db
      .insert(inboundMessages)
      .values({
        id: newId(),
        ownerId: this.deps.ownerId,
        channel: 'telegram',
        externalMessageId: String(update.update_id),
        rawText: update.message?.text ?? update.callback_query?.data ?? null,
        status: 'received',
        receivedAt: now.toISOString(),
        purgeAfter: new Date(now.getTime() + 90 * 86_400_000).toISOString(),
      })
      .onConflictDoNothing()
      .run();
    if (inserted.changes === 0) return 'duplicate';
    const inbound = this.db
      .select({ id: inboundMessages.id })
      .from(inboundMessages)
      .where(
        and(
          eq(inboundMessages.channel, 'telegram'),
          eq(inboundMessages.externalMessageId, String(update.update_id)),
        ),
      )
      .get();

    const text = update.message?.text?.trim() ?? '';
    const startMatch = /^\/start(?:@\w+)?\s+([A-Za-z0-9]{8})$/.exec(text);
    if (startMatch) {
      await this.pair(chatId, (startMatch[1] as string).toUpperCase());
      return 'ok';
    }

    if (!this.isLinked(chatId)) {
      if (update.callback_query) await this.deps.telegram.answerCallback(update.callback_query.id);
      await this.deps.telegram.sendMessage(chatId, REFUSAL);
      return 'refused';
    }

    if (update.callback_query) {
      await this.onCallback(chatId, update.callback_query.id, update.callback_query.data ?? '');
      return 'ok';
    }
    if (text.startsWith('/')) {
      await this.onCommand(chatId, text);
      return 'ok';
    }
    if (text) await this.onText(chatId, text, inbound?.id ?? null);
    return 'ok';
  }

  isLinked(chatId: string): boolean {
    return Boolean(
      this.db
        .select({ id: channelConnections.id })
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.ownerId, this.deps.ownerId),
            eq(channelConnections.channel, 'telegram'),
            eq(channelConnections.externalId, chatId),
            eq(channelConnections.status, 'active'),
            isNull(channelConnections.deletedAt),
          ),
        )
        .get(),
    );
  }

  private async pair(chatId: string, code: string): Promise<void> {
    if (!this.pairingLimiter.hit(chatId)) {
      await this.deps.telegram.sendMessage(chatId, REFUSAL);
      return;
    }
    const nowIsoStr = this.deps.now().toISOString();
    const pending = this.db
      .select()
      .from(pairingCodes)
      .where(
        and(
          eq(pairingCodes.ownerId, this.deps.ownerId),
          eq(pairingCodes.channel, 'telegram'),
          isNull(pairingCodes.usedAt),
          gt(pairingCodes.expiresAt, nowIsoStr),
        ),
      )
      .orderBy(desc(pairingCodes.createdAt))
      .get();
    if (!pending) {
      await this.deps.telegram.sendMessage(chatId, REFUSAL);
      return;
    }
    if (!safeEqual(sha256(code), pending.codeHash)) {
      const attempts = pending.attempts + 1;
      this.db
        .update(pairingCodes)
        .set({ attempts, ...(attempts >= PAIRING_MAX_ATTEMPTS ? { usedAt: nowIsoStr } : {}) })
        .where(eq(pairingCodes.id, pending.id))
        .run();
      await this.deps.telegram.sendMessage(chatId, REFUSAL);
      return;
    }
    this.db.transaction((tx) => {
      tx.update(pairingCodes)
        .set({ usedAt: nowIsoStr })
        .where(eq(pairingCodes.id, pending.id))
        .run();
      tx.update(channelConnections)
        .set({ status: 'revoked', updatedAt: nowIsoStr })
        .where(
          and(
            eq(channelConnections.ownerId, this.deps.ownerId),
            eq(channelConnections.channel, 'telegram'),
          ),
        )
        .run();
      const id = newId();
      tx.insert(channelConnections)
        .values({
          id,
          ownerId: this.deps.ownerId,
          channel: 'telegram',
          externalId: chatId,
          linkedAt: nowIsoStr,
        })
        .run();
      audit(tx, this.deps.ownerId, 'bot', 'channel_connections', id, 'link', undefined, {
        channel: 'telegram',
      });
    });
    await this.deps.telegram.sendMessage(
      chatId,
      'Pronto! Este chat foi vinculado ao Todo Controle.',
    );
  }

  // ---------- resolução de entidades ----------

  private aliasCandidates(
    entityType: 'card' | 'account' | 'person' | 'category',
  ): AliasCandidate[] {
    const owner = this.deps.ownerId;
    const rows = this.db
      .select({ entityId: aliases.entityId, alias: aliases.alias })
      .from(aliases)
      .where(
        and(
          eq(aliases.ownerId, owner),
          eq(aliases.entityType, entityType),
          isNull(aliases.deletedAt),
        ),
      )
      .all();
    return rows;
  }

  private paymentOptions(): Option[] {
    const owner = this.deps.ownerId;
    const c = this.db
      .select({ id: cards.id, label: cards.name })
      .from(cards)
      .where(and(eq(cards.ownerId, owner), isNull(cards.deletedAt), eq(cards.archived, false)))
      .all()
      .map((r) => ({ ...r, kind: 'card' as const }));
    const a = this.db
      .select({ id: accounts.id, label: accounts.name })
      .from(accounts)
      .where(
        and(eq(accounts.ownerId, owner), isNull(accounts.deletedAt), eq(accounts.archived, false)),
      )
      .all()
      .map((r) => ({ ...r, kind: 'account' as const }));
    return [...c, ...a];
  }

  private peopleOptions(): Option[] {
    return this.db
      .select({ id: people.id, label: people.name })
      .from(people)
      .where(
        and(
          eq(people.ownerId, this.deps.ownerId),
          eq(people.isSelf, false),
          isNull(people.deletedAt),
        ),
      )
      .all();
  }

  private parserContext() {
    const opts = this.paymentOptions();
    const paymentAliases = [
      ...opts.map((o) => ({ alias: o.label, kind: o.kind as 'card' | 'account' })),
      ...this.aliasCandidates('card').map((a) => ({ alias: a.alias, kind: 'card' as const })),
      ...this.aliasCandidates('account').map((a) => ({ alias: a.alias, kind: 'account' as const })),
    ];
    const personAliases = [
      ...this.peopleOptions().map((p) => p.label),
      ...this.aliasCandidates('person').map((a) => a.alias),
    ];
    return { paymentAliases, personAliases };
  }

  private resolve(extraction: Extraction): DraftPayload {
    const payload: DraftPayload = {
      extraction,
      payment: null,
      people: [],
      categoryId: null,
      choices: [],
    };
    const payOpts = this.paymentOptions();
    const byId = new Map(payOpts.map((o) => [o.id, o]));
    if (extraction.payment) {
      const kinds =
        extraction.payment.kind === 'unknown'
          ? (['card', 'account'] as const)
          : ([extraction.payment.kind] as const);
      const cands: AliasCandidate[] = [];
      for (const k of kinds) {
        cands.push(...this.aliasCandidates(k));
        cands.push(
          ...payOpts.filter((o) => o.kind === k).map((o) => ({ entityId: o.id, alias: o.label })),
        );
      }
      const r = resolveAlias(extraction.payment.hint, cands);
      if (r.status === 'match') {
        const o = byId.get(r.entityId);
        if (o?.kind) payload.payment = { kind: o.kind, id: o.id, label: o.label };
      } else if (r.status === 'ambiguous') {
        payload.choices.push({
          field: 'payment',
          options: r.options.map((id) => byId.get(id)).filter((o): o is Option => !!o),
        });
      }
    }
    if (
      !payload.payment &&
      !payload.choices.some((c) => c.field === 'payment') &&
      payOpts.length > 0
    ) {
      payload.choices.push({ field: 'payment', options: payOpts.slice(0, 8) });
    }

    const pOpts = this.peopleOptions();
    const pById = new Map(pOpts.map((o) => [o.id, o]));
    const pCands = [
      ...this.aliasCandidates('person'),
      ...pOpts.map((o) => ({ entityId: o.id, alias: o.label })),
    ];
    extraction.split.forEach((s, index) => {
      const r = resolveAlias(s.person_hint, pCands);
      if (r.status === 'match' && pById.get(r.entityId)) {
        payload.people.push({
          id: r.entityId,
          label: (pById.get(r.entityId) as Option).label,
          percent: s.percent,
        });
      } else {
        payload.people.push(null);
        const options =
          r.status === 'ambiguous'
            ? r.options.map((id) => pById.get(id)).filter((o): o is Option => !!o)
            : pOpts.slice(0, 8);
        payload.choices.push({ field: 'person', index, options });
      }
    });

    if (extraction.category_hint) {
      const cats = this.db
        .select({ id: categories.id, label: categories.name })
        .from(categories)
        .where(and(eq(categories.ownerId, this.deps.ownerId), isNull(categories.deletedAt)))
        .all();
      const r = resolveAlias(extraction.category_hint, [
        ...this.aliasCandidates('category'),
        ...cats.map((c) => ({ entityId: c.id, alias: c.label })),
      ]);
      if (r.status === 'match') payload.categoryId = r.entityId;
    }
    return payload;
  }

  private toInput(p: DraftPayload, draftId: string): TransactionInputT | null {
    const e = p.extraction;
    if (
      !p.payment ||
      e.amount_cents === null ||
      e.amount_cents <= 0 ||
      p.people.some((x) => x === null)
    )
      return null;
    return {
      clientId: `draft:${draftId}`,
      type: e.type === 'income' ? 'income' : 'expense',
      description: e.description ?? 'Lançamento',
      amountCents: e.amount_cents,
      date: e.date,
      accountId: p.payment.kind === 'account' ? p.payment.id : null,
      cardId: p.payment.kind === 'card' ? p.payment.id : null,
      categoryId: p.categoryId,
      status: 'paid',
      installments: p.payment.kind === 'card' ? e.installments : 1,
      splits: p.people.map((x) => ({
        personId: (x as { id: string }).id,
        percent: (x as { percent: number }).percent,
      })),
      source: 'telegram',
    };
  }

  private summary(p: DraftPayload): string {
    const e = p.extraction;
    const lines = [
      `${e.type === 'income' ? 'Receita' : 'Despesa'}: ${e.description ?? '—'}`,
      `Valor: ${e.amount_cents !== null ? formatBRL(e.amount_cents) : '—'}${e.installments > 1 ? ` em ${e.installments}x` : ''}`,
      `Data: ${e.date.split('-').reverse().join('/')}`,
      `Pagamento: ${p.payment?.label ?? '—'}`,
    ];
    const ppl = p.people.filter(
      (x): x is { id: string; label: string; percent: number } => x !== null,
    );
    if (ppl.length) lines.push(`Divisão: ${ppl.map((x) => `${x.label} ${x.percent}%`).join(', ')}`);
    return lines.join('\n');
  }

  private buttonsFor(draftId: string, p: DraftPayload): InlineButton[][] {
    const choice = p.choices[0];
    if (choice) {
      return [
        ...choice.options.map((o, i) => [{ text: o.label, callback_data: `p:${draftId}:${i}` }]),
        [{ text: '↩️ Desfazer', callback_data: `u:${draftId}` }],
      ];
    }
    return [
      [
        { text: '✅ Confirmar', callback_data: `c:${draftId}` },
        { text: '✏️ Corrigir', callback_data: `f:${draftId}` },
        { text: '↩️ Desfazer', callback_data: `u:${draftId}` },
      ],
    ];
  }

  private async onText(chatId: string, text: string, inboundId: string | null): Promise<void> {
    const ctx = this.parserContext();
    const { extraction, via } = await extractMessage(
      this.deps.llm,
      text,
      this.today(),
      ctx,
      this.deps.logger,
    );
    if (inboundId) {
      this.db
        .update(inboundMessages)
        .set({ parsedJson: JSON.stringify({ via, intent: extraction.intent }), status: 'parsed' })
        .where(eq(inboundMessages.id, inboundId))
        .run();
    }
    if (extraction.intent === 'query_next_month') return this.onCommand(chatId, '/proximo');
    if (extraction.intent === 'query_receivables') return this.onCommand(chatId, '/devendo');
    if (extraction.intent === 'query_balance') return this.onCommand(chatId, '/saldo');
    if (extraction.intent !== 'create_transaction') {
      await this.deps.telegram.sendMessage(chatId, HELP);
      return;
    }
    if (extraction.amount_cents === null) {
      await this.deps.telegram.sendMessage(chatId, 'Qual o valor? Ex.: "mercado 230 nubank".');
      return;
    }
    const payload = this.resolve(extraction);
    if (!payload.payment && payload.choices.length === 0) {
      await this.deps.telegram.sendMessage(
        chatId,
        'Cadastre um cartão ou conta no app antes de lançar.',
      );
      return;
    }
    const id = newId();
    this.db
      .insert(drafts)
      .values({
        id,
        ownerId: this.deps.ownerId,
        inboundMessageId: inboundId,
        payloadJson: JSON.stringify(payload),
        status: payload.choices.length ? 'needs_choice' : 'pending',
        expiresAt: new Date(this.deps.now().getTime() + DRAFT_TTL_MS).toISOString(),
      })
      .run();
    const ask = payload.choices[0]
      ? `\n\nEscolha ${payload.choices[0].field === 'payment' ? 'o pagamento' : 'a pessoa'}:`
      : '';
    await this.deps.telegram.sendMessage(
      chatId,
      `${this.summary(payload)}${ask}`,
      this.buttonsFor(id, payload),
    );
  }

  private loadDraft(id: string) {
    const d = this.db
      .select()
      .from(drafts)
      .where(and(eq(drafts.id, id), eq(drafts.ownerId, this.deps.ownerId)))
      .get();
    if (!d) return null;
    return { row: d, payload: JSON.parse(d.payloadJson) as DraftPayload };
  }

  private saveDraft(id: string, payload: DraftPayload, status: string): void {
    this.db
      .update(drafts)
      .set({ payloadJson: JSON.stringify(payload), status, updatedAt: nowIso() })
      .where(eq(drafts.id, id))
      .run();
  }

  private async onCallback(chatId: string, callbackId: string, data: string): Promise<void> {
    const [action, draftId, arg] = data.split(':');
    const d = draftId ? this.loadDraft(draftId) : null;
    if (!d || !action) {
      await this.deps.telegram.answerCallback(callbackId, 'Rascunho não encontrado');
      return;
    }
    const expired = d.row.expiresAt < this.deps.now().toISOString();
    const open = d.row.status === 'pending' || d.row.status === 'needs_choice';
    if (open && expired) {
      this.saveDraft(d.row.id, d.payload, 'expired');
      await this.deps.telegram.answerCallback(callbackId, 'Rascunho expirado');
      return;
    }

    if (action === 'p' && open) {
      const choice = d.payload.choices.shift();
      const opt = choice?.options[Number(arg)];
      if (!choice || !opt) {
        await this.deps.telegram.answerCallback(callbackId, 'Opção inválida');
        return;
      }
      if (choice.field === 'payment' && opt.kind)
        d.payload.payment = { kind: opt.kind, id: opt.id, label: opt.label };
      if (choice.field === 'person' && choice.index !== undefined) {
        const percent = d.payload.extraction.split[choice.index]?.percent ?? 100;
        d.payload.people[choice.index] = { id: opt.id, label: opt.label, percent };
      }
      this.saveDraft(d.row.id, d.payload, d.payload.choices.length ? 'needs_choice' : 'pending');
      await this.deps.telegram.answerCallback(callbackId);
      await this.deps.telegram.sendMessage(
        chatId,
        this.summary(d.payload),
        this.buttonsFor(d.row.id, d.payload),
      );
      return;
    }

    if (action === 'c' && d.row.status === 'pending') {
      const input = this.toInput(d.payload, d.row.id);
      if (!input) {
        await this.deps.telegram.answerCallback(callbackId, 'Faltam dados');
        return;
      }
      const created = createTransaction(this.db, this.deps.ownerId, input, 'bot', (tx, r) => {
        d.payload.createdIds = r.transactionIds;
        tx.update(drafts)
          .set({ payloadJson: JSON.stringify(d.payload), status: 'confirmed', updatedAt: nowIso() })
          .where(eq(drafts.id, d.row.id))
          .run();
      });
      await this.deps.telegram.answerCallback(callbackId, 'Lançado');
      await this.deps.telegram.sendMessage(
        chatId,
        `✅ Lançado (${created.transactionIds.length} lançamento${created.transactionIds.length > 1 ? 's' : ''}).\n${this.nextMonthLine()}`,
      );
      return;
    }

    if (action === 'u') {
      await this.undoDraft(chatId, d.row.id, d.row.status, d.payload);
      await this.deps.telegram.answerCallback(callbackId);
      return;
    }

    if (action === 'f' && open) {
      this.saveDraft(d.row.id, d.payload, 'cancelled');
      await this.deps.telegram.answerCallback(callbackId);
      await this.deps.telegram.sendMessage(chatId, 'Ok, envie a mensagem corrigida.');
      return;
    }
    await this.deps.telegram.answerCallback(callbackId, 'Nada a fazer');
  }

  private async undoDraft(chatId: string, id: string, status: string, payload: DraftPayload) {
    if (status === 'confirmed' && payload.createdIds?.length) {
      this.db.transaction((tx) => {
        softDeleteTransactions(tx, this.deps.ownerId, payload.createdIds ?? [], 'bot');
        tx.update(drafts)
          .set({ status: 'cancelled', updatedAt: nowIso() })
          .where(eq(drafts.id, id))
          .run();
      });
      await this.deps.telegram.sendMessage(chatId, '↩️ Lançamento desfeito.');
      return;
    }
    if (status === 'pending' || status === 'needs_choice') {
      this.saveDraft(id, payload, 'cancelled');
      await this.deps.telegram.sendMessage(chatId, '↩️ Rascunho descartado.');
      return;
    }
    await this.deps.telegram.sendMessage(chatId, 'Nada para desfazer.');
  }

  nextMonthLine(): string {
    const p = this.projectNextMonth();
    return `Próx. mês: ${formatBRL(p.totalCents)} · Sua parte: ${formatBRL(p.ownerCents)} · A receber: ${formatBRL(p.receivableCents)}`;
  }

  projectNextMonth() {
    const month = nextMonthKey(this.today());
    const self = getSelfPerson(this.db, this.deps.ownerId);
    const rows = this.db
      .select({ personId: transactionSplits.personId, amountCents: transactionSplits.amountCents })
      .from(transactionSplits)
      .innerJoin(transactions, eq(transactions.id, transactionSplits.transactionId))
      .innerJoin(invoices, eq(invoices.id, transactions.invoiceId))
      .where(
        and(
          eq(transactions.ownerId, this.deps.ownerId),
          isNull(transactions.deletedAt),
          isNull(transactionSplits.deletedAt),
          like(invoices.dueDate, `${month}-%`),
        ),
      )
      .all();
    let total = 0;
    let owner = 0;
    for (const r of rows) {
      total += r.amountCents;
      if (r.personId === self.id) owner += r.amountCents;
    }
    return { month, totalCents: total, ownerCents: owner, receivableCents: total - owner };
  }

  private async onCommand(chatId: string, text: string): Promise<void> {
    const cmd = normalizeAlias(text.split(/\s+/)[0] ?? '').replace(/@.*/, '');
    const send = (t: string) => this.deps.telegram.sendMessage(chatId, t);
    const arg = text.split(/\s+/).slice(1).join(' ').trim();
    const today = this.today();
    const owner = this.deps.ownerId;
    switch (cmd) {
      case 'resumo':
        return send(summaryText(this.db, owner, today));
      case 'fatura':
        return send(invoicesText(this.db, owner, today, arg || undefined));
      case 'orcamento':
        return send(budgetsText(this.db, owner, today));
      case 'hoje':
        return send(todayText(this.db, owner, today));
      case 'proximo':
        return send(this.nextMonthLine());
      case 'devendo': {
        const rows = this.db
          .select({
            name: people.name,
            amount: receivables.amountCents,
            received: receivables.receivedCents,
          })
          .from(receivables)
          .innerJoin(people, eq(people.id, receivables.personId))
          .where(and(eq(receivables.ownerId, this.deps.ownerId), isNull(receivables.deletedAt)))
          .all();
        const totals = new Map<string, number>();
        for (const r of rows) totals.set(r.name, (totals.get(r.name) ?? 0) + r.amount - r.received);
        const lines = [...totals.entries()]
          .filter(([, v]) => v > 0)
          .map(([n, v]) => `${n}: ${formatBRL(v)}`);
        return send(lines.length ? lines.join('\n') : 'Ninguém está devendo.');
      }
      case 'saldo': {
        const accs = this.db
          .select()
          .from(accounts)
          .where(and(eq(accounts.ownerId, this.deps.ownerId), isNull(accounts.deletedAt)))
          .all();
        const lines = accs.map((a) => {
          const txs = this.db
            .select({ type: transactions.type, amount: transactions.amountCents })
            .from(transactions)
            .where(
              and(
                eq(transactions.accountId, a.id),
                eq(transactions.status, 'paid'),
                isNull(transactions.deletedAt),
              ),
            )
            .all();
          const bal = txs.reduce(
            (s, t) => s + (t.type === 'income' ? t.amount : -t.amount),
            a.openingBalanceCents,
          );
          return `${a.name}: ${formatBRL(bal)}`;
        });
        return send(lines.length ? lines.join('\n') : 'Nenhuma conta cadastrada.');
      }
      case 'desfazer': {
        const last = this.db
          .select()
          .from(drafts)
          .where(and(eq(drafts.ownerId, this.deps.ownerId), eq(drafts.status, 'confirmed')))
          .orderBy(desc(drafts.updatedAt))
          .get();
        if (!last) return send('Nada para desfazer.');
        return this.undoDraft(
          chatId,
          last.id,
          last.status,
          JSON.parse(last.payloadJson) as DraftPayload,
        );
      }
      default:
        return send(HELP);
    }
  }
}

/** Gera um código de pareamento (8 chars, 10 min). Retorna o código em claro uma única vez. */
export function createPairingCode(
  db: DB,
  ownerId: string,
  code: string,
  now: Date,
): { expiresAt: string } {
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
  db.transaction((tx) => {
    tx.update(pairingCodes)
      .set({ usedAt: now.toISOString() })
      .where(and(eq(pairingCodes.ownerId, ownerId), isNull(pairingCodes.usedAt)))
      .run();
    tx.insert(pairingCodes)
      .values({ id: newId(), ownerId, channel: 'telegram', codeHash: sha256(code), expiresAt })
      .run();
  });
  return { expiresAt };
}

export function purgeOldMessages(db: DB, now: Date): number {
  const res = db.$client
    .prepare(
      'UPDATE inbound_messages SET raw_text = NULL WHERE purge_after < ? AND raw_text IS NOT NULL',
    )
    .run(now.toISOString());
  return res.changes;
}
