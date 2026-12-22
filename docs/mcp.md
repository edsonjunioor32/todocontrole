# MCP remoto do todocontrole

Servidor MCP (Model Context Protocol) embutido no `apps/api`, para clientes de
IA consultarem e lançarem dados financeiros com segurança. Transporte
**Streamable HTTP stateless** em `POST /mcp` (GET/DELETE respondem 405), SDK
oficial `@modelcontextprotocol/sdk`. Valores monetários são sempre **centavos**
inteiros.

## Segurança em resumo

- **Nasce desligado.** Só responde com `MCP_ENABLED=true` no `.env`; desligado,
  `/mcp` é 404. Assim o deploy pode subir antes de existirem tokens.
- **Um token Bearer por cliente** (prefixo `tcm_`), gerado com aleatoriedade
  criptográfica e guardado no banco **somente como hash SHA-256**. O valor em
  claro aparece uma única vez, na criação/rotação pela CLI.
- **Escopos:** `read` enxerga só as tools de leitura no `tools/list` (chamar
  uma tool de escrita devolve erro de tool inexistente, sem tocar nos dados);
  `read_write` enxerga todas.
- **Escrita segura:** sem delete físico, sem export/import/backup, sem
  Telegram/auth. Criação e pagamento exigem `idempotency_key` (sem espaços,
  mesma regra dos pagamentos web) — repetir a mesma chamada devolve o
  resultado original sem duplicar; reusar a chave com dados diferentes
  devolve conflito. A chave tem escopo **por cliente**: dois clientes podem
  usar a mesma chave sem colidir. Repetir a chave de um lançamento já
  excluído devolve `deleted: true` e não recria. Toda escrita vai para o
  `audit_log` com ator `mcp:<nome-do-cliente>`.
- Rate limit por IP (120/min) e por cliente (300/min), contando **cada
  chamada** MCP — um lote JSON-RPC consome uma unidade por mensagem. A
  autenticação (e 1 unidade de limite por IP) acontece **antes** de ler o
  corpo da requisição. Sem token, com token inválido ou revogado: `401`.

## Tools

### Leitura (`read` e `read_write`)

| Tool | O que faz |
| --- | --- |
| `summary_month` | Resumo do mês: saldos, gasto do titular, faturas abertas, a receber por pessoa, projeção |
| `transactions_list` | Lançamentos com filtros (mês/período, categoria, conta, cartão, tipo, texto), teto de 200 |
| `invoices_list` | Faturas com fechamento, vencimento, status, total, pago e saldo a pagar |
| `invoice_get` | Detalhe de uma fatura, com itens e divisão por pessoa |
| `accounts_list` / `cards_list` / `categories_list` / `people_list` | Cadastros (pessoas sem chave Pix) |
| `budgets_status` | Orçamentos do mês com limite, gasto e percentual |
| `goals_list` | Metas com progresso e contribuições |
| `recurrences_list` | Recorrências cadastradas |
| `receivables_list` | Valores a receber, com recebido e saldo |
| `report_monthly` | Relatório do mês por categoria/cartão/conta/pessoa/mês |

### Escrita (`read_write`)

| Tool | O que faz |
| --- | --- |
| `transaction_create` | Receita/despesa/estorno em conta ou cartão, com parcelamento e rateio; exige `idempotency_key` |
| `transaction_update` | Descrição, categoria, status e observação; schema estrito (campo não permitido é erro); recusa fatura não aberta (409 `invoice_closed`, mesma regra da web) e não altera status de pagamento de fatura, transferência ou lançamento de cartão |
| `invoice_payment_create` | Paga fatura a partir de uma conta; exige `idempotency_key`; recusa valor acima do saldo |
| `receivable_payment_create` | Confirma recebimento total/parcial; exige `idempotency_key` |
| `budget_upsert` | Cria ou ajusta o orçamento de uma categoria/mês |
| `goal_create` | Cria meta; exige `idempotency_key` |
| `goal_contribution_create` | Aporte/resgate em meta; exige `idempotency_key` |

## Tokens (CLI)

Local (na raiz do repositório):

```bash
npm run mcp-tokens -w @todocontrole/api -- create pipa read_write
npm run mcp-tokens -w @todocontrole/api -- create claude read
npm run mcp-tokens -w @todocontrole/api -- list
npm run mcp-tokens -w @todocontrole/api -- rotate pipa
npm run mcp-tokens -w @todocontrole/api -- revoke claude
```

Na VPS, dentro do container em produção (a CLI entra no bundle do build):

```bash
docker exec todocontrole-api node build/mcp/tokens-cli.js create pipa read_write
docker exec todocontrole-api node build/mcp/tokens-cli.js list
```

`list` nunca mostra token nem hash. `rotate` invalida o token anterior na
hora e **não reativa cliente revogado** (409): revogação é definitiva para
aquele nome — para voltar, crie um cliente com outro nome. Guarde cada token no cofre/config do cliente correspondente — nunca no
repositório, em chat ou em log.

## Configuração dos clientes

Endpoint: `https://<seu-dominio>/mcp` (o mesmo domínio do nginx atual), com
header `Authorization: Bearer <token-do-cliente>`.

Claude Code:

```bash
claude mcp add --transport http todocontrole https://<seu-dominio>/mcp \
  --header "Authorization: Bearer <token>"
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.todocontrole]
url = "https://<seu-dominio>/mcp"
http_headers = { Authorization = "Bearer <token>" }
```

Genérico (JSON, formato comum de clientes MCP):

```json
{
  "mcpServers": {
    "todocontrole": {
      "type": "http",
      "url": "https://<seu-dominio>/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

## Deploy

1. Suba a nova imagem pelo fluxo normal (`deploy/deploy.sh`). A migration
   `0003_mcp_tokens` cria a tabela de tokens e a `0004_mcp_idempotency_unique`
   cria o índice único parcial `transactions_mcp_source_ref_uq` (por
   `owner_id`, prefixo da chave `source_ref` antes de `.` e
   `coalesce(installment_number, 0)`) somente para `source = 'mcp' AND source_ref IS NOT NULL`
   — dados de outros canais não são alterados nem afetados, e nada é apagado
   automaticamente. Com `MCP_ENABLED` ausente ou `false`, nada muda para quem
   usa o app.
   *(Se algum banco de teste já tiver duplicatas `source = 'mcp'`, confira
   antes em modo somente leitura: `SELECT owner_id, CASE WHEN instr(source_ref,'.')>0 THEN substr(source_ref,1,instr(source_ref,'.')-1) ELSE source_ref END AS k, coalesce(installment_number,0) AS p, COUNT(*) c FROM transactions WHERE source='mcp' AND source_ref IS NOT NULL GROUP BY 1,2,3 HAVING c>1;`.)*
2. O nginx atual já faz proxy de `/` para a API, então `/mcp` funciona sem
   alteração de `deploy/nginx-todocontrole.conf` (o rate limit geral de
   20r/s se aplica; há ainda os limites internos do MCP). O
   `docker-compose.yml` não muda: o `.env` já é injetado no container.
3. Crie os tokens pela CLI no container (acima), um por cliente, com o menor
   escopo necessário.
4. Adicione `MCP_ENABLED=true` ao `.env` da VPS e recrie o container
   (`docker compose up -d` no diretório de deploy).
5. Smoke test: `curl -i -X POST https://<seu-dominio>/mcp` sem token deve
   responder `401`; com token, um `tools/list` deve listar as tools do escopo.

**Rollback:** ponha `MCP_ENABLED=false` e recrie o container — o MCP some
(404) sem tocar nos dados. Voltar a imagem para uma anterior também é seguro:
a tabela `mcp_tokens` extra é ignorada pelo código antigo, e lançamentos com
`source = 'mcp'` são texto livre na coluna existente.
