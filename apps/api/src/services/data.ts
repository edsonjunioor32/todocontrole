import {
  computeSplits,
  convertLegacyState,
  formatBRL,
  invoiceForPurchase,
  invoiceForReference,
  parseStatement,
  verifyOurocardTotal,
  statementDedupeKey,
  type LegacyState,
  type StatementFormat,
} from '@todocontrole/core';
import { and, eq, getTableColumns, gte, inArray, isNull, lte } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { DB } from '../db/client.ts';
import {
  accounts,
  aliases,
  auditLog,
  budgets,
  cards,
  categories,
  goalContributions,
  goals,
  installmentGroups,
  invoices,
  people,
  receivablePayments,
  receivables,
  recurrences,
  settings,
  transactionSplits,
  transactions,
} from '../db/schema.ts';
import { audit, HttpError, newId, nowIso, sha256 } from '../lib/util.ts';
import {
  createTransaction,
  ensureInvoice,
  getSelfPerson,
  insertSplits,
  invoiceSummary,
  splitsOf,
} from './finance.ts';

/** Ordem respeita as chaves estrangeiras (pais antes dos filhos). */
export const BACKUP_TABLES = {
  accounts,
  cards,
  categories,
  people,
  aliases,
  invoices,
  installmentGroups,
  recurrences,
  transactions,
  transactionSplits,
  receivables,
  receivablePayments,
  budgets,
  goals,
  goalContributions,
  settings,
} as const satisfies Record<string, SQLiteTable>;
export type BackupTable = keyof typeof BACKUP_TABLES;
export const BACKUP_VERSION = 2;
export const BACKUP_SCHEMA = 1;

type AnyRow = Record<string, unknown>;

export function exportAll(db: DB, ownerId: string, now: Date) {
  const data: Record<string, AnyRow[]> = {};
  for (const [name, table] of Object.entries(BACKUP_TABLES)) {
    const t = table as typeof accounts;
    data[name] = db.select().from(t).where(eq(t.ownerId, ownerId)).all();
  }
  return {
    app: 'todocontrole',
    version: BACKUP_VERSION,
    schema: BACKUP_SCHEMA,
    exportedAt: now.toISOString(),
    data,
  };
}

const csvCell = (v: string) => (/[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const brl = (cents: number) => formatBRL(cents).replace('R$ ', '');

export function exportTransactionsCSV(db: DB, ownerId: string): string {
  const self = getSelfPerson(db, ownerId);
  const rows = db
    .select()
    .from(transactions)
    .where(and(eq(transactions.ownerId, ownerId), isNull(transactions.deletedAt)))
    .orderBy(transactions.date)
    .all();
  const name = (table: typeof accounts) =>
    new Map(
      db
        .select({ id: table.id, name: table.name })
        .from(table)
        .where(eq(table.ownerId, ownerId))
        .all()
        .map((r) => [r.id, r.name]),
    );
  const accs = name(accounts);
  const crds = name(cards as unknown as typeof accounts);
  const cats = name(categories as unknown as typeof accounts);
  const invs = new Map(
    db
      .select({ id: invoices.id, ref: invoices.referenceMonth })
      .from(invoices)
      .where(eq(invoices.ownerId, ownerId))
      .all()
      .map((i) => [i.id, i.ref]),
  );
  const splits = splitsOf(
    db,
    rows.map((r) => r.id),
  );
  const header =
    'data;descricao;tipo;valor;status;categoria;conta;cartao;fatura;parte_titular;terceiros';
  const lines = rows.map((r) => {
    const mine = splits.filter((s) => s.transactionId === r.id);
    const own = mine.filter((s) => s.personId === self.id).reduce((a, s) => a + s.amountCents, 0);
    const others = mine
      .filter((s) => s.personId !== self.id)
      .reduce((a, s) => a + s.amountCents, 0);
    return [
      r.date,
      r.description,
      r.type,
      brl(r.amountCents),
      r.status,
      (r.categoryId && cats.get(r.categoryId)) || '',
      (r.accountId && accs.get(r.accountId)) || '',
      (r.cardId && crds.get(r.cardId)) || '',
      (r.invoiceId && invs.get(r.invoiceId)) || '',
      brl(own),
      brl(others),
    ]
      .map((v) => csvCell(String(v)))
      .join(';');
  });
  return [header, ...lines].join('\n') + '\n';
}

function validateRows(name: BackupTable, rows: unknown, ownerId: string): AnyRow[] {
  if (rows === undefined) return [];
  if (!Array.isArray(rows)) throw new HttpError(422, `${name}: deve ser uma lista`);
  const cols = getTableColumns(BACKUP_TABLES[name]) as Record<
    string,
    { dataType: string; notNull: boolean; hasDefault: boolean }
  >;
  return rows.map((raw, i) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
      throw new HttpError(422, `${name}[${i}]: registro inválido`);
    const row = raw as AnyRow;
    if (typeof row.id !== 'string' || row.id.length === 0 || row.id.length > 64)
      throw new HttpError(422, `${name}[${i}]: id inválido`);
    const out: AnyRow = {};
    for (const [k, v] of Object.entries(row)) {
      const col = cols[k];
      if (!col) throw new HttpError(422, `${name}[${i}]: campo desconhecido ${k}`);
      if (v === null) {
        if (col.notNull) throw new HttpError(422, `${name}[${i}].${k}: obrigatório`);
      } else if (
        (col.dataType === 'string' && typeof v !== 'string') ||
        (col.dataType === 'number' && !Number.isSafeInteger(v)) ||
        (col.dataType === 'boolean' && typeof v !== 'boolean')
      ) {
        throw new HttpError(422, `${name}[${i}].${k}: tipo inválido`);
      }
      out[k] = v;
    }
    for (const [k, col] of Object.entries(cols)) {
      if (col.notNull && !col.hasDefault && !(k in out) && k !== 'ownerId')
        throw new HttpError(422, `${name}[${i}].${k}: obrigatório`);
    }
    out.ownerId = ownerId;
    return out;
  });
}

/** Restaura um backup exportado. Valida tudo antes e grava numa transação única. */
export function importBackup(
  db: DB,
  ownerId: string,
  backup: { version: number; data: Record<string, unknown> },
  mode: 'merge' | 'replace',
) {
  if (backup.version !== BACKUP_VERSION) throw new HttpError(422, 'versão de backup não suportada');
  const unknown = Object.keys(backup.data).filter((k) => !Object.hasOwn(BACKUP_TABLES, k));
  if (unknown.length > 0) throw new HttpError(422, `tabelas desconhecidas: ${unknown.join(', ')}`);
  const names = Object.keys(BACKUP_TABLES) as BackupTable[];
  if (mode === 'replace') {
    const missing = names.filter(
      (n) => !Object.hasOwn(backup.data, n) || backup.data[n] === undefined,
    );
    if (missing.length > 0)
      throw new HttpError(422, `seções obrigatórias ausentes: ${missing.join(', ')}`);
  }
  const parsed = new Map(names.map((n) => [n, validateRows(n, backup.data[n], ownerId)]));
  const inserted: Record<string, number> = {};
  try {
    db.transaction((tx) => {
      if (mode === 'replace') {
        for (const n of [...names].reverse()) {
          const t = BACKUP_TABLES[n] as typeof accounts;
          tx.delete(t).where(eq(t.ownerId, ownerId)).run();
        }
      }
      for (const n of names) {
        const rows = parsed.get(n) ?? [];
        let count = 0;
        for (const row of rows) {
          const r = tx
            .insert(BACKUP_TABLES[n])
            .values(row as never)
            .onConflictDoNothing()
            .run();
          count += r.changes;
        }
        inserted[n] = count;
      }
      const selfCount = tx
        .select({ id: people.id })
        .from(people)
        .where(and(eq(people.ownerId, ownerId), eq(people.isSelf, true), isNull(people.deletedAt)))
        .all().length;
      if (selfCount > 1) throw new HttpError(422, 'backup com mais de um titular');
      getSelfPerson(tx, ownerId);
      audit(tx, ownerId, 'web', 'backup', '*', `import_${mode}`, undefined, inserted);
    });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(422, 'backup inconsistente (referências ou campos obrigatórios)');
  }
  return { mode, inserted };
}

// ---------------- extratos ----------------

/** Origens gravadas por importações (inclui 'import', legado anterior à origem real). */
const IMPORTED_SOURCES = new Set(['import', 'ourocard', 'ofx', 'csv', 'legacy', 'backup']);

/** Orçamentos do app antigo cuja categoria foi mapeada; os demais viram warning. */
export function legacyBudgetRows(
  rows: readonly { legacyCategoryId: string; month: string; limitCents: number }[],
  cat: (legacyId: string | null) => string | null,
  warnings: string[],
): { categoryId: string; month: string; limitCents: number }[] {
  const out: { categoryId: string; month: string; limitCents: number }[] = [];
  for (const b of rows) {
    const categoryId = cat(b.legacyCategoryId);
    if (!categoryId) {
      warnings.push(
        `orçamento ${b.month} da categoria ${b.legacyCategoryId} sem categoria, ignorado`,
      );
      continue;
    }
    out.push({ categoryId, month: b.month, limitCents: b.limitCents });
  }
  return out;
}

export interface StatementImportInput {
  content: string;
  format?: StatementFormat | undefined;
  accountId?: string | null | undefined;
  cardId?: string | null | undefined;
  categoryId?: string | null | undefined;
  invertSign?: boolean | undefined;
  invoiceReferenceMonth?: string | null | undefined;
  /** Permite gravar fatura cujo total impresso diverge do calculado. */
  acceptTotalMismatch?: boolean | undefined;
  /** Data de hoje (America/Sao_Paulo) para derivar o status da fatura. */
  today?: string | undefined;
  dryRun: boolean;
}

/** Valor com sinal de um lançamento existente, do ponto de vista do extrato. */
function signedAmount(t: { type: string; amountCents: number; transferDirection: string | null }) {
  const inflow =
    t.type === 'income' ||
    t.type === 'refund' ||
    (t.type === 'transfer' && t.transferDirection === 'in');
  return inflow ? t.amountCents : -t.amountCents;
}

export function importStatement(db: DB, ownerId: string, input: StatementImportInput) {
  const target = input.cardId
    ? db
        .select({ id: cards.id })
        .from(cards)
        .where(and(eq(cards.id, input.cardId), eq(cards.ownerId, ownerId), isNull(cards.deletedAt)))
        .get()
    : db
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.id, input.accountId ?? ''),
            eq(accounts.ownerId, ownerId),
            isNull(accounts.deletedAt),
          ),
        )
        .get();
  if (!target)
    throw new HttpError(404, input.cardId ? 'cartão não encontrado' : 'conta não encontrada');
  const isCard = Boolean(input.cardId);
  const parsed = parseStatement(input.content, input.format);
  // Regras dependem do formato efetivamente detectado, não só do informado.
  const isOurocard = parsed.format === 'ourocard';
  if (isOurocard && !isCard) throw new HttpError(422, 'fatura Ourocard exige cartão como destino');
  const referenceMonth = input.invoiceReferenceMonth ?? parsed.referenceMonth ?? null;
  if (isOurocard && !referenceMonth)
    throw new HttpError(422, 'não foi possível identificar o mês de referência da fatura');
  const rows = parsed.rows.map((r) => ({
    ...r,
    amountCents: input.invertSign ? -r.amountCents : r.amountCents,
  }));

  const totalCheck = isOurocard ? verifyOurocardTotal(parsed, rows) : null;
  if (!input.dryRun && totalCheck?.matches === false && !input.acceptTotalMismatch)
    throw new HttpError(
      422,
      'total da fatura diverge do calculado; revise ou confirme com acceptTotalMismatch',
    );
  const baseStatementKey = (row: { date: string; amountCents: number; description: string }) =>
    statementDedupeKey(row);
  const statementKey = (
    row: {
      date: string;
      amountCents: number;
      description: string;
      installmentNumber?: number | null;
      installmentCount?: number | null;
    },
    invoiceMonth?: string | null,
  ) => {
    const base = baseStatementKey(row);
    if (!isOurocard) return base;
    return `${base}|invoice:${invoiceMonth ?? ''}|installment:${row.installmentNumber ?? ''}/${row.installmentCount ?? ''}`;
  };

  const invoiceReferenceById = new Map(
    isCard
      ? db
          .select({ id: invoices.id, referenceMonth: invoices.referenceMonth })
          .from(invoices)
          .where(
            and(
              eq(invoices.ownerId, ownerId),
              eq(invoices.cardId, target.id),
              isNull(invoices.deletedAt),
            ),
          )
          .all()
          .map((invoice) => [invoice.id, invoice.referenceMonth] as const)
      : [],
  );

  const dates = rows.map((r) => r.date).sort();
  const existing =
    rows.length === 0
      ? []
      : db
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.ownerId, ownerId),
              isNull(transactions.deletedAt),
              isCard ? eq(transactions.cardId, target.id) : eq(transactions.accountId, target.id),
              gte(transactions.date, dates[0] as string),
              lte(transactions.date, dates[dates.length - 1] as string),
            ),
          )
          .all();
  const existingKeys = new Map<string, number>();
  const existingByBaseKey = new Map<string, (typeof existing)[number][]>();
  for (const t of existing) {
    const row = {
      date: t.date,
      // Na fatura Ourocard compras são positivas e créditos negativos.
      amountCents: isOurocard ? -signedAmount(t) : signedAmount(t),
      description: t.description,
      installmentNumber: t.installmentNumber,
      installmentCount: t.installmentCount,
    };
    const baseKey = baseStatementKey(row);
    const k = statementKey(row, isOurocard ? invoiceReferenceById.get(t.invoiceId ?? '') : null);
    existingKeys.set(k, (existingKeys.get(k) ?? 0) + 1);
    const candidates = existingByBaseKey.get(baseKey) ?? [];
    candidates.push(t);
    existingByBaseKey.set(baseKey, candidates);
  }
  const occurrences = new Map<string, number>();
  const refs = rows.map((r) => {
    const key = statementKey(r, isOurocard ? referenceMonth : null);
    const baseKey = baseStatementKey(r);
    const nth = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, nth);
    const ref = r.fitId
      ? `fit:${sha256(`${target.id}|${r.fitId}`).slice(0, 40)}`
      : `imp:${sha256(`${target.id}|${key}|${nth}`).slice(0, 40)}`;
    return { key, baseKey, nth, ref };
  });
  const seenRefs = new Set(
    refs.length === 0
      ? []
      : db
          .select({ ref: transactions.sourceRef })
          .from(transactions)
          .where(
            and(
              eq(transactions.ownerId, ownerId),
              inArray(
                transactions.sourceRef,
                refs.map((r) => r.ref),
              ),
            ),
          )
          .all()
          .map((r) => r.ref),
  );

  const repairIds = new Set<string>();
  const preview = rows.map((r, i) => {
    const { key, baseKey, nth, ref } = refs[i] as (typeof refs)[number];
    const type = isOurocard
      ? r.amountCents < 0
        ? 'refund'
        : 'expense'
      : r.amountCents < 0
        ? 'expense'
        : isCard
          ? 'refund'
          : 'income';
    // FITID identifica a operação no destino mesmo quando os dados coincidem com outra linha.
    const reason = r.fitId
      ? seenRefs.has(ref)
        ? 'fitid'
        : null
      : seenRefs.has(ref) || nth <= (existingKeys.get(key) ?? 0)
        ? 'hash'
        : null;
    if (r.fitId && r.amountCents !== 0) seenRefs.add(ref);
    const candidates = existingByBaseKey.get(baseKey) ?? [];
    const repairCandidate =
      isOurocard && reason === null
        ? (candidates.find(
            (candidate) =>
              !repairIds.has(candidate.id) &&
              IMPORTED_SOURCES.has(candidate.source) &&
              invoiceReferenceById.get(candidate.invoiceId ?? '') !== referenceMonth &&
              (candidate.installmentNumber ?? null) === (r.installmentNumber ?? null) &&
              (candidate.installmentCount ?? null) === (r.installmentCount ?? null),
          ) ?? null)
        : null;
    if (repairCandidate) repairIds.add(repairCandidate.id);
    return {
      ...r,
      type,
      amountCents: Math.abs(r.amountCents),
      duplicate: reason !== null,
      reason: repairCandidate ? 'invoice' : reason,
      repairId: repairCandidate?.id ?? null,
      repairStatus: repairCandidate?.status ?? null,
      ref,
    };
  });
  const fresh = preview.filter((p) => !p.duplicate && p.amountCents > 0);
  let created = 0;
  let corrected = 0;
  let correctionInvoiceId: string | null = isOurocard
    ? ([...invoiceReferenceById.entries()].find(([, month]) => month === referenceMonth)?.[0] ??
      null)
    : null;
  const ensureCorrectionInvoice = () => {
    if (correctionInvoiceId || !isOurocard || !isCard || !referenceMonth)
      return correctionInvoiceId;
    const card = db
      .select({ id: cards.id, closingDay: cards.closingDay, dueDay: cards.dueDay })
      .from(cards)
      .where(and(eq(cards.id, target.id), eq(cards.ownerId, ownerId), isNull(cards.deletedAt)))
      .get();
    if (!card) throw new HttpError(404, 'cartão não encontrado');
    correctionInvoiceId = ensureInvoice(
      db,
      ownerId,
      card.id,
      invoiceForReference(referenceMonth, card),
    ).id;
    return correctionInvoiceId;
  };
  const correctionStatus = (invoiceId: string, current: string | null): 'paid' | 'pending' => {
    const today = input.today ?? nowIso().slice(0, 10);
    if (invoiceSummary(db, ownerId, invoiceId, today).status === 'paid') return 'paid';
    return current === 'paid' ? 'paid' : 'pending';
  };
  // Origem real do lançamento: o formato efetivamente detectado.
  const importSource: StatementFormat = parsed.format;
  // Reparos e criações são atômicos: falha no meio não deixa importação parcial.
  if (!input.dryRun)
    db.transaction((tx) => {
      for (const p of fresh) {
        if (p.repairId) {
          const invoiceId = ensureCorrectionInvoice();
          if (!invoiceId) throw new HttpError(422, 'não foi possível resolver a fatura Ourocard');
          const values = {
            type: p.type as 'expense' | 'refund',
            description: p.description.slice(0, 200),
            amountCents: p.amountCents,
            date: p.date,
            accountId: null,
            cardId: target.id,
            invoiceId,
            status: correctionStatus(invoiceId, p.repairStatus),
            installmentNumber: p.installmentNumber ?? null,
            installmentCount: p.installmentCount ?? null,
            source: importSource,
            sourceRef: p.ref,
            note: 'Importado de fatura Ourocard',
            ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
            updatedAt: nowIso(),
          };
          tx.update(transactions)
            .set(values)
            .where(and(eq(transactions.ownerId, ownerId), eq(transactions.id, p.repairId)))
            .run();
          audit(tx, ownerId, 'web', 'transactions', p.repairId, 'update', undefined, values);
          corrected += 1;
          continue;
        }
        const res = createTransaction(
          tx,
          ownerId,
          {
            clientId: p.ref,
            type: p.type as 'expense' | 'income' | 'refund',
            description: p.description.slice(0, 200),
            amountCents: p.amountCents,
            date: p.date,
            accountId: isCard ? null : target.id,
            cardId: isCard ? target.id : null,
            categoryId: input.categoryId ?? null,
            status: 'paid',
            installments: 1,
            splits: [],
            source: importSource,
            note: 'Importado de extrato',
            ...(isCard && referenceMonth ? { invoiceReferenceMonth: referenceMonth } : {}),
            ...(p.installmentNumber !== undefined
              ? { installmentNumber: p.installmentNumber }
              : {}),
            ...(p.installmentCount !== undefined ? { installmentCount: p.installmentCount } : {}),
          },
          'web',
        );
        if (!res.idempotent) created += 1;
      }
    });
  return {
    dryRun: input.dryRun,
    total: rows.length,
    toImport: fresh.length,
    duplicates: preview.filter((p) => p.duplicate).length,
    created,
    corrected,
    errors: parsed.errors,
    format: parsed.format,
    ...(totalCheck
      ? {
          referenceMonth,
          ignoredRows: parsed.ignoredRows ?? 0,
          expectedTotalCents: totalCheck.expectedTotalCents,
          calculatedTotalCents: totalCheck.calculatedTotalCents,
          totalVerifiable: totalCheck.verifiable,
          totalMatches: totalCheck.matches,
        }
      : {}),
    rows: preview.map(({ ref: _r, repairId: _repairId, repairStatus: _s, ...p }) => p),
  };
}

// ---------------- app antigo ----------------

export const THIRD_PARTY_PERSON = 'Terceiros';

export function importLegacy(db: DB, ownerId: string, state: LegacyState, dryRun: boolean) {
  const plan = convertLegacyState(state);
  if (dryRun) return { dryRun, report: plan.report };
  const already = db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(eq(auditLog.ownerId, ownerId), eq(auditLog.entity, 'legacy_import')))
    .get();
  if (already) throw new HttpError(409, 'importação do app antigo já realizada');
  const warnings = [...plan.report.warnings];

  db.transaction((tx) => {
    const self = getSelfPerson(tx, ownerId);
    const accMap = new Map<string, string>();
    for (const a of plan.accounts) {
      const id = newId();
      tx.insert(accounts)
        .values({
          id,
          ownerId,
          name: a.name,
          type: a.type,
          openingBalanceCents: a.openingBalanceCents,
          color: a.color,
        })
        .run();
      accMap.set(a.legacyId, id);
    }
    const cardMap = new Map<string, { id: string; closingDay: number; dueDay: number }>();
    for (const c of plan.cards) {
      const id = newId();
      tx.insert(cards)
        .values({
          id,
          ownerId,
          name: c.name,
          brand: c.brand,
          limitCents: c.limitCents,
          closingDay: c.closingDay,
          dueDay: c.dueDay,
          color: c.color,
        })
        .run();
      cardMap.set(c.legacyId, { id, closingDay: c.closingDay, dueDay: c.dueDay });
    }
    const catMap = new Map(plan.categories.map((c) => [c.legacyId, newId()]));
    for (const c of plan.categories) {
      tx.insert(categories)
        .values({
          id: catMap.get(c.legacyId) as string,
          ownerId,
          name: c.name,
          kind: c.kind,
          color: c.color,
          parentId: c.legacyParentId ? (catMap.get(c.legacyParentId) ?? null) : null,
        })
        .run();
    }
    const cat = (id: string | null) => (id ? (catMap.get(id) ?? null) : null);

    let thirdId: string | null = null;
    if (plan.transactions.some((t) => t.thirdParty)) {
      const existing = tx
        .select({ id: people.id })
        .from(people)
        .where(
          and(
            eq(people.ownerId, ownerId),
            eq(people.name, THIRD_PARTY_PERSON),
            isNull(people.deletedAt),
          ),
        )
        .get();
      thirdId = existing?.id ?? newId();
      if (!existing)
        tx.insert(people).values({ id: thirdId, ownerId, name: THIRD_PARTY_PERSON }).run();
    }

    for (const b of legacyBudgetRows(plan.budgets, cat, warnings)) {
      tx.insert(budgets)
        .values({ id: newId(), ownerId, ...b })
        .onConflictDoNothing()
        .run();
    }
    for (const g of plan.goals)
      tx.insert(goals)
        .values({ id: newId(), ownerId, ...g })
        .run();

    const firstAccount = plan.accounts[0] ? accMap.get(plan.accounts[0].legacyId) : undefined;
    for (const r of plan.recurrences) {
      if (!firstAccount) {
        warnings.push(`recorrência ${r.legacyId} sem conta, ignorada`);
        continue;
      }
      tx.insert(recurrences)
        .values({
          id: newId(),
          ownerId,
          description: r.description,
          type: 'expense',
          rule: JSON.stringify(r.rule),
          estimatedCents: r.estimatedCents,
          accountId: firstAccount,
          categoryId: cat(r.legacyCategoryId),
          splitsJson: '[]',
          startDate: r.startDate,
        })
        .run();
    }

    for (const t of plan.transactions) {
      const card = t.legacyCardId ? cardMap.get(t.legacyCardId) : undefined;
      const base = {
        ownerId,
        description: t.description.slice(0, 200),
        amountCents: t.amountCents,
        date: t.date,
        categoryId: cat(t.legacyCategoryId),
        installmentNumber: t.installmentNumber,
        installmentCount: t.installmentCount,
        source: 'legacy' as const,
        note: t.note,
      };
      if (t.type === 'transfer') {
        const outId = newId();
        const inId = t.legacyToAccountId ? newId() : null;
        tx.insert(transactions)
          .values({
            ...base,
            id: outId,
            type: 'transfer',
            accountId: accMap.get(t.legacyAccountId as string) ?? null,
            status: t.status,
            transferDirection: 'out',
            transferPeerId: inId,
            sourceRef: `legacy:${t.legacyId}:out`,
          })
          .run();
        if (inId)
          tx.insert(transactions)
            .values({
              ...base,
              id: inId,
              type: 'transfer',
              accountId: accMap.get(t.legacyToAccountId as string) ?? null,
              status: t.status,
              transferDirection: 'in',
              transferPeerId: outId,
              sourceRef: `legacy:${t.legacyId}:in`,
            })
            .run();
        continue;
      }
      const invoice = card
        ? ensureInvoice(
            tx,
            ownerId,
            card.id,
            t.billingMonth
              ? invoiceForReference(t.billingMonth, card)
              : invoiceForPurchase(t.date, card),
          )
        : null;
      const id = newId();
      tx.insert(transactions)
        .values({
          ...base,
          id,
          type: t.type,
          accountId: card ? null : (accMap.get(t.legacyAccountId as string) ?? null),
          cardId: card?.id ?? null,
          invoiceId: invoice?.id ?? null,
          status: card ? 'pending' : t.status,
          sourceRef: `legacy:${t.legacyId}`,
        })
        .run();
      const shares = t.thirdParty && thirdId ? [{ personId: thirdId, percent: 100 }] : [];
      insertSplits(tx, ownerId, id, computeSplits(t.amountCents, self.id, shares));
    }
    audit(tx, ownerId, 'web', 'legacy_import', '*', 'import', undefined, plan.report);
  });
  return { dryRun, report: { ...plan.report, warnings } };
}

/** Exclusão lógica de todos os lançamentos (e splits) do titular. */
export function deleteAllTransactions(db: DB, ownerId: string) {
  return db.transaction((tx) => {
    const ts = nowIso();
    const ids = tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(eq(transactions.ownerId, ownerId), isNull(transactions.deletedAt)))
      .all()
      .map((r) => r.id);
    if (ids.length > 0) {
      tx.update(transactions)
        .set({ deletedAt: ts, updatedAt: ts })
        .where(and(eq(transactions.ownerId, ownerId), isNull(transactions.deletedAt)))
        .run();
      tx.update(transactionSplits)
        .set({ deletedAt: ts, updatedAt: ts })
        .where(and(eq(transactionSplits.ownerId, ownerId), isNull(transactionSplits.deletedAt)))
        .run();
    }
    audit(tx, ownerId, 'web', 'transactions', '*', 'delete_all', { count: ids.length }, undefined);
    return { deleted: ids.length };
  });
}
