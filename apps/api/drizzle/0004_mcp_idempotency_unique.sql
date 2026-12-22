-- Gerado via drizzle-kit 0.31.6 e ajustado manualmente: o serializador SQLite
-- do drizzle-kit insere crases em vírgulas dentro de expressões de índice.
-- Mantém 0004_snapshot.json em sincronia com apps/api/src/db/schema.ts.
CREATE UNIQUE INDEX `transactions_mcp_source_ref_uq` ON `transactions` (`owner_id`, (CASE WHEN instr(`source_ref`, '.') > 0 THEN substr(`source_ref`, 1, instr(`source_ref`, '.') - 1) ELSE `source_ref` END), (coalesce(`installment_number`, 0))) WHERE `source` = 'mcp' AND `source_ref` IS NOT NULL;
