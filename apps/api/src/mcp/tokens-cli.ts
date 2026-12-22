import { openDatabase } from '../db/client.ts';
import { HttpError } from '../lib/util.ts';
import {
  createMcpToken,
  listMcpTokens,
  revokeMcpToken,
  rotateMcpToken,
  type McpScope,
} from './tokens.ts';

/**
 * CLI de tokens do MCP. Uso:
 *   npm run mcp-tokens -w @todocontrole/api -- create <nome> [read|read_write]
 *   npm run mcp-tokens -w @todocontrole/api -- list
 *   npm run mcp-tokens -w @todocontrole/api -- rotate <nome>
 *   npm run mcp-tokens -w @todocontrole/api -- revoke <nome>
 * Na VPS (container): docker exec todocontrole-api node build/mcp/tokens-cli.js list
 * O token em claro aparece uma única vez, na criação/rotação.
 */
const [command, name, scopeArg] = process.argv.slice(2);
const usage =
  'Uso: mcp-tokens create <nome> [read|read_write] | list | rotate <nome> | revoke <nome>';

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

if (!command || !['create', 'list', 'rotate', 'revoke'].includes(command)) fail(usage);
if (command !== 'list' && !name) fail(usage);
const scope: McpScope = scopeArg === 'read_write' ? 'read_write' : 'read';
if (scopeArg && scopeArg !== 'read' && scopeArg !== 'read_write') fail(usage);

const { db, sqlite } = openDatabase(process.env.DATABASE_PATH ?? './data/todocontrole.db');
const ownerId = process.env.OWNER_ID ?? 'owner';

try {
  if (command === 'create') {
    const r = createMcpToken(db, ownerId, name as string, scope);
    process.stdout.write(
      `Cliente "${r.name}" (${r.scope}) criado. Token (guarde agora, não será mostrado de novo):\n${r.token}\n`,
    );
  } else if (command === 'list') {
    const rows = listMcpTokens(db, ownerId);
    if (rows.length === 0) process.stdout.write('Nenhum token MCP cadastrado.\n');
    for (const r of rows) {
      process.stdout.write(
        `${r.name}\t${r.scope}\tcriado ${r.createdAt}\túltimo uso ${r.lastUsedAt ?? 'nunca'}${r.revokedAt ? `\trevogado ${r.revokedAt}` : ''}\n`,
      );
    }
  } else if (command === 'rotate') {
    const r = rotateMcpToken(db, ownerId, name as string);
    process.stdout.write(
      `Token de "${r.name}" (${r.scope}) rotacionado; o anterior já não funciona. Novo token:\n${r.token}\n`,
    );
  } else {
    const ok = revokeMcpToken(db, ownerId, name as string);
    process.stdout.write(
      ok ? `Token "${name}" revogado.\n` : `Token "${name}" não encontrado ou já revogado.\n`,
    );
    if (!ok) process.exitCode = 1;
  }
} catch (err) {
  fail(err instanceof HttpError ? err.message : 'erro inesperado');
} finally {
  sqlite.close();
}
