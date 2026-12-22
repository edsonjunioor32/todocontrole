import { and, eq, isNull } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { mcpTokens } from '../db/schema.ts';
import { HttpError, newId, nowIso, randomToken, safeEqual, sha256 } from '../lib/util.ts';

export type McpScope = 'read' | 'read_write';

export interface McpClient {
  id: string;
  name: string;
  scope: McpScope;
}

const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

function assertName(name: string): void {
  if (!NAME_RE.test(name)) {
    throw new HttpError(422, 'nome do cliente deve ter 1-64 caracteres [a-zA-Z0-9_-]');
  }
}

function findByName(db: DB, ownerId: string, name: string) {
  return db
    .select()
    .from(mcpTokens)
    .where(and(eq(mcpTokens.ownerId, ownerId), eq(mcpTokens.name, name)))
    .get();
}

/**
 * Cria um token para o cliente. O valor em claro é devolvido uma única vez;
 * no banco fica somente o hash SHA-256.
 */
export function createMcpToken(
  db: DB,
  ownerId: string,
  name: string,
  scope: McpScope,
): { token: string; name: string; scope: McpScope } {
  assertName(name);
  if (findByName(db, ownerId, name)) {
    throw new HttpError(409, `já existe token para "${name}" (use rotate ou revoke)`);
  }
  const token = `tcm_${randomToken(32)}`;
  db.insert(mcpTokens)
    .values({ id: newId(), ownerId, name, tokenHash: sha256(token), scope })
    .run();
  return { token, name, scope };
}

/** Lista clientes sem expor token nem hash. */
export function listMcpTokens(db: DB, ownerId: string) {
  return db
    .select({
      name: mcpTokens.name,
      scope: mcpTokens.scope,
      createdAt: mcpTokens.createdAt,
      lastUsedAt: mcpTokens.lastUsedAt,
      revokedAt: mcpTokens.revokedAt,
    })
    .from(mcpTokens)
    .where(eq(mcpTokens.ownerId, ownerId))
    .orderBy(mcpTokens.name)
    .all();
}

export function revokeMcpToken(db: DB, ownerId: string, name: string): boolean {
  const r = db
    .update(mcpTokens)
    .set({ revokedAt: nowIso(), updatedAt: nowIso() })
    .where(
      and(eq(mcpTokens.ownerId, ownerId), eq(mcpTokens.name, name), isNull(mcpTokens.revokedAt)),
    )
    .run();
  return r.changes > 0;
}

/** Gera um token novo para o cliente e invalida o anterior na hora. */
export function rotateMcpToken(
  db: DB,
  ownerId: string,
  name: string,
): { token: string; name: string; scope: McpScope } {
  const row = findByName(db, ownerId, name);
  if (!row) throw new HttpError(404, `token "${name}" não encontrado`);
  // Rotate não reativa cliente revogado em silêncio: revogação é decisão
  // explícita; para voltar, crie um cliente com outro nome.
  if (row.revokedAt) {
    throw new HttpError(409, `token "${name}" está revogado; rotate não reativa cliente revogado`);
  }
  const token = `tcm_${randomToken(32)}`;
  db.update(mcpTokens)
    .set({ tokenHash: sha256(token), updatedAt: nowIso() })
    .where(eq(mcpTokens.id, row.id))
    .run();
  return { token, name, scope: row.scope as McpScope };
}

/**
 * Autentica o Bearer contra os hashes guardados. A busca é pelo hash e a
 * confirmação final usa comparação em tempo constante.
 */
export function authenticateMcpToken(db: DB, ownerId: string, token: string): McpClient | null {
  if (!/^tcm_[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  const hash = sha256(token);
  const row = db
    .select()
    .from(mcpTokens)
    .where(
      and(
        eq(mcpTokens.ownerId, ownerId),
        eq(mcpTokens.tokenHash, hash),
        isNull(mcpTokens.revokedAt),
        isNull(mcpTokens.deletedAt),
      ),
    )
    .get();
  if (!row || !safeEqual(row.tokenHash, hash)) return null;
  db.update(mcpTokens).set({ lastUsedAt: nowIso() }).where(eq(mcpTokens.id, row.id)).run();
  return { id: row.id, name: row.name, scope: row.scope as McpScope };
}
