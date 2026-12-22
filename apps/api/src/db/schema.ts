import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const common = () => ({
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull(),
  createdAt: text('created_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  updatedAt: text('updated_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  deletedAt: text('deleted_at'),
});

export const accounts = sqliteTable('accounts', {
  ...common(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  openingBalanceCents: integer('opening_balance_cents').notNull().default(0),
  color: text('color'),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
});

export const cards = sqliteTable('cards', {
  ...common(),
  name: text('name').notNull(),
  brand: text('brand'),
  limitCents: integer('limit_cents').notNull().default(0),
  closingDay: integer('closing_day').notNull(),
  dueDay: integer('due_day').notNull(),
  paymentAccountId: text('payment_account_id').references(() => accounts.id),
  color: text('color'),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
});

export const categories = sqliteTable('categories', {
  ...common(),
  name: text('name').notNull(),
  parentId: text('parent_id'),
  kind: text('kind').notNull(),
  icon: text('icon'),
  color: text('color'),
  budgetAlerts: integer('budget_alerts', { mode: 'boolean' }).notNull().default(true),
});

export const people = sqliteTable('people', {
  ...common(),
  name: text('name').notNull(),
  isSelf: integer('is_self', { mode: 'boolean' }).notNull().default(false),
  pixKey: text('pix_key'),
  defaultCardId: text('default_card_id').references(() => cards.id),
});

export const aliases = sqliteTable(
  'aliases',
  {
    ...common(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    alias: text('alias').notNull(),
    aliasNormalized: text('alias_normalized').notNull(),
  },
  (t) => [
    uniqueIndex('aliases_type_norm_uq').on(t.ownerId, t.entityType, t.aliasNormalized),
    index('aliases_type_norm_idx').on(t.entityType, t.aliasNormalized),
  ],
);

export const invoices = sqliteTable(
  'invoices',
  {
    ...common(),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id),
    referenceMonth: text('reference_month').notNull(),
    closingDate: text('closing_date').notNull(),
    dueDate: text('due_date').notNull(),
    status: text('status').notNull().default('open'),
    manualOverride: integer('manual_override', { mode: 'boolean' }).notNull().default(false),
    carriedBalanceCents: integer('carried_balance_cents').notNull().default(0),
  },
  (t) => [uniqueIndex('invoices_card_ref_uq').on(t.cardId, t.referenceMonth)],
);

export const installmentGroups = sqliteTable('installment_groups', {
  ...common(),
  description: text('description').notNull(),
  totalCents: integer('total_cents').notNull(),
  count: integer('count').notNull(),
  firstDate: text('first_date').notNull(),
  cardId: text('card_id').references(() => cards.id),
});

export const recurrences = sqliteTable('recurrences', {
  ...common(),
  description: text('description').notNull(),
  rule: text('rule').notNull(),
  estimatedCents: integer('estimated_cents').notNull(),
  accountId: text('account_id').references(() => accounts.id),
  cardId: text('card_id').references(() => cards.id),
  categoryId: text('category_id').references(() => categories.id),
  type: text('type').notNull().default('expense'),
  splitsJson: text('splits_json').notNull().default('[]'),
  startDate: text('start_date').notNull(),
  endDate: text('end_date'),
  lastGenerated: text('last_generated'),
});

export const transactions = sqliteTable(
  'transactions',
  {
    ...common(),
    type: text('type').notNull(),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
    date: text('date').notNull(),
    accountId: text('account_id').references(() => accounts.id),
    cardId: text('card_id').references(() => cards.id),
    invoiceId: text('invoice_id').references(() => invoices.id),
    categoryId: text('category_id').references(() => categories.id),
    status: text('status').notNull().default('paid'),
    installmentGroupId: text('installment_group_id').references(() => installmentGroups.id),
    installmentNumber: integer('installment_number'),
    installmentCount: integer('installment_count'),
    recurrenceId: text('recurrence_id').references(() => recurrences.id),
    source: text('source').notNull().default('app'),
    sourceRef: text('source_ref'),
    transferPeerId: text('transfer_peer_id'),
    transferDirection: text('transfer_direction'),
    estimated: integer('estimated', { mode: 'boolean' }).notNull().default(false),
    note: text('note'),
  },
  (t) => [
    index('transactions_date_idx').on(t.date),
    index('transactions_invoice_idx').on(t.invoiceId),
    index('transactions_group_idx').on(t.installmentGroupId),
    index('transactions_source_ref_idx').on(t.source, t.sourceRef),
    // Idempotência MCP no banco: único por (owner, prefixo da chave, parcela).
    // Cobre replay exato e payload divergente (mesmo prefixo antes do '.') sem
    // afetar lançamentos de outros canais nem exigir exclusão de dados legados.
    uniqueIndex('transactions_mcp_source_ref_uq')
      .on(
        t.ownerId,
        sql`CASE WHEN instr(${t.sourceRef}, '.') > 0 THEN substr(${t.sourceRef}, 1, instr(${t.sourceRef}, '.') - 1) ELSE ${t.sourceRef} END`,
        sql`coalesce(${t.installmentNumber}, 0)`,
      )
      .where(sql`${t.source} = 'mcp' AND ${t.sourceRef} IS NOT NULL`),
    index('transactions_card_deleted_idx').on(t.cardId, t.deletedAt),
    index('transactions_owner_date_idx').on(t.ownerId, t.date),
  ],
);

export const transactionSplits = sqliteTable(
  'transaction_splits',
  {
    ...common(),
    transactionId: text('transaction_id')
      .notNull()
      .references(() => transactions.id),
    personId: text('person_id')
      .notNull()
      .references(() => people.id),
    amountCents: integer('amount_cents').notNull(),
  },
  (t) => [index('splits_person_idx').on(t.personId), index('splits_tx_idx').on(t.transactionId)],
);

export const receivables = sqliteTable(
  'receivables',
  {
    ...common(),
    personId: text('person_id')
      .notNull()
      .references(() => people.id),
    invoiceId: text('invoice_id').references(() => invoices.id),
    amountCents: integer('amount_cents').notNull(),
    receivedCents: integer('received_cents').notNull().default(0),
    status: text('status').notNull().default('pending'),
  },
  (t) => [uniqueIndex('receivables_person_invoice_uq').on(t.personId, t.invoiceId)],
);

export const receivablePayments = sqliteTable('receivable_payments', {
  ...common(),
  receivableId: text('receivable_id')
    .notNull()
    .references(() => receivables.id),
  amountCents: integer('amount_cents').notNull(),
  date: text('date').notNull(),
  accountId: text('account_id').references(() => accounts.id),
});

export const budgets = sqliteTable(
  'budgets',
  {
    ...common(),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    month: text('month').notNull(),
    limitCents: integer('limit_cents').notNull(),
  },
  (t) => [uniqueIndex('budgets_cat_month_uq').on(t.categoryId, t.month)],
);

export const channelConnections = sqliteTable(
  'channel_connections',
  {
    ...common(),
    channel: text('channel').notNull(),
    externalId: text('external_id').notNull(),
    linkedAt: text('linked_at').notNull(),
    status: text('status').notNull().default('active'),
  },
  (t) => [index('channel_conn_idx').on(t.channel, t.externalId)],
);

export const pairingCodes = sqliteTable('pairing_codes', {
  ...common(),
  channel: text('channel').notNull(),
  codeHash: text('code_hash').notNull(),
  expiresAt: text('expires_at').notNull(),
  attempts: integer('attempts').notNull().default(0),
  usedAt: text('used_at'),
});

export const inboundMessages = sqliteTable(
  'inbound_messages',
  {
    ...common(),
    channel: text('channel').notNull(),
    externalMessageId: text('external_message_id').notNull(),
    rawText: text('raw_text'),
    parsedJson: text('parsed_json'),
    status: text('status').notNull().default('received'),
    receivedAt: text('received_at').notNull(),
    purgeAfter: text('purge_after').notNull(),
  },
  (t) => [uniqueIndex('inbound_external_uq').on(t.channel, t.externalMessageId)],
);

export const drafts = sqliteTable('drafts', {
  ...common(),
  inboundMessageId: text('inbound_message_id').references(() => inboundMessages.id),
  payloadJson: text('payload_json').notNull(),
  status: text('status').notNull().default('pending'),
  expiresAt: text('expires_at').notNull(),
});

export const settings = sqliteTable('settings', {
  ...common(),
  notificationTime: text('notification_time').notNull().default('09:00'),
  timezone: text('timezone').notNull().default('America/Sao_Paulo'),
  weeklySummary: integer('weekly_summary', { mode: 'boolean' }).notNull().default(true),
  pixKey: text('pix_key'),
});

export const sessions = sqliteTable(
  'sessions',
  {
    ...common(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
    lastUsedAt: text('last_used_at'),
    userAgent: text('user_agent'),
  },
  (t) => [uniqueIndex('sessions_token_uq').on(t.tokenHash)],
);

/** Tokens Bearer do MCP remoto, um por cliente; só o hash SHA-256 é guardado. */
export const mcpTokens = sqliteTable(
  'mcp_tokens',
  {
    ...common(),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull(),
    scope: text('scope').notNull().default('read'),
    lastUsedAt: text('last_used_at'),
    revokedAt: text('revoked_at'),
  },
  (t) => [
    uniqueIndex('mcp_tokens_name_uq').on(t.ownerId, t.name),
    uniqueIndex('mcp_tokens_hash_uq').on(t.tokenHash),
  ],
);

export const auditLog = sqliteTable(
  'audit_log',
  {
    ...common(),
    actor: text('actor').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    action: text('action').notNull(),
    beforeJson: text('before_json'),
    afterJson: text('after_json'),
  },
  (t) => [index('audit_entity_idx').on(t.entity, t.entityId)],
);

export const goals = sqliteTable('goals', {
  ...common(),
  name: text('name').notNull(),
  targetCents: integer('target_cents').notNull(),
  currentCents: integer('current_cents').notNull().default(0),
  deadline: text('deadline'),
  color: text('color'),
  accountId: text('account_id').references(() => accounts.id),
});

export const goalContributions = sqliteTable(
  'goal_contributions',
  {
    ...common(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id),
    amountCents: integer('amount_cents').notNull(),
    date: text('date').notNull(),
    note: text('note'),
  },
  (t) => [index('goal_contrib_goal_idx').on(t.goalId)],
);

/** Avisos já enviados (orçamento 80%/100%, vencimentos, resumo semanal) — garante envio único. */
export const notificationLog = sqliteTable(
  'notification_log',
  {
    ...common(),
    kind: text('kind').notNull(),
    key: text('key').notNull(),
  },
  (t) => [uniqueIndex('notification_log_uq').on(t.ownerId, t.kind, t.key)],
);
