# Todo Controle v2

Controle financeiro pessoal: cartões, faturas, divisão de gastos com terceiros e bot do Telegram.

Monorepo com npm workspaces (Node 24, npm 11):

| Pacote | O que é |
|---|---|
| `packages/core` | Domínio puro em TypeScript, sem I/O: centavos, datas (America/Sao_Paulo), faturas, parcelas, splits, apelidos, parser pt-BR, projeção, recebíveis e esquemas Zod |
| `apps/api` | API Hono (`@hono/node-server`) + SQLite (better-sqlite3) + Drizzle, autenticação por senha, webhook do Telegram e cron |
| `deploy/` | Docker Compose, nginx e backup para a VPS |
| `dist/` | App legado (GitHub Pages), sem mudanças |

## Setup local

```bash
npm install
cp .env.example .env            # preencha AUTH_PASSWORD_HASH (veja abaixo)
npm run hash-password -w @todocontrole/api -- "minha-senha-bem-longa"
# cole o hash em AUTH_PASSWORD_HASH e use DATABASE_PATH=./data/todocontrole.db
set -a; . ./.env; set +a
npm run dev -w @todocontrole/api   # http://localhost:8095/health
```

Login: `POST /api/auth/login {"password": "..."}` retorna um `token`. Envie `Authorization: Bearer <token>` nas rotas `/api/*`. A sessão dura 30 dias e é revogada com `POST /api/auth/logout`.

## Rotas da API (planejamento, relatórios e dados)

Todas exigem `Authorization: Bearer <token>`, usam valores em **centavos** (inteiros), datas `YYYY-MM-DD` (America/Sao_Paulo) e respondem `{ "data": ... }` (erros: `{ "error": "..." }` com 404/409/422).

| Método e rota | Corpo / query | Resposta (`data`) |
| --- | --- | --- |
| `GET/POST/PATCH/DELETE /api/budgets[/:id]` | `{categoryId, month: "YYYY-MM", limitCents}` | orçamento (409 se já houver para categoria+mês) |
| `GET /api/budgets/status?month=` | — | `[{budgetId, categoryId, categoryName, month, limitCents, spentCents, remainingCents, percent, level: ok\|warning\|exceeded}]` — gasto só do titular, incluindo subcategorias |
| `GET/POST/PATCH/DELETE /api/goals[/:id]` | `{name, targetCents, currentCents?, deadline?, color?, accountId?}` | meta; a lista inclui `progressPercent` e `contributions` |
| `POST /api/goals/:id/contributions` | `{amountCents (±), date?, note?}` | meta atualizada (422 se o resgate deixar negativo) |
| `GET/POST/PATCH/DELETE /api/recurrences[/:id]` | `{description, type: expense\|income, rule: {freq: monthly\|weekly\|yearly, day, month?}, estimatedCents, accountId\|cardId, categoryId?, splits?, startDate, endDate?}` | recorrência com `rule` e `splits` já como objetos |
| `POST /api/recurrences/run` | — | `{created, from, to}` — gera pendentes estimados do início do mês até hoje+31 (idempotente; também roda no cron das 09:00) |
| `POST /api/transactions/:id/confirm` | `{amountCents?, date?}` | lançamento com splits (conta → `paid`; `estimated=false`); 409 se já confirmado |
| `POST /api/transactions/delete-all` | `{confirm: "EXCLUIR TUDO"}` | `{deleted}` — exclusão lógica + `audit_log` |
| `GET /api/reports/summary?from&to&groupBy=` | `groupBy`: category, month, card, account, person | `{totals, groups: [{key, label, expenseCents, refundCents, netExpenseCents, incomeCents, selfExpenseCents, thirdPartyExpenseCents, count}]}` |
| `GET /api/reports/drilldown?from&to&groupBy&key` | `key` = `groups[].key` (`none` = sem grupo) | lançamentos (com splits) do agrupamento |
| `GET /api/summary?month=` | — | `{month, accounts: [{id, name, type, balanceCents, projectedCents}], selfSpendCents, openInvoices: [...], openInvoicesTotal, duePerPerson: [{personId, name, receivablesCents, openInvoicesCents, totalCents}], nextMonth: {month, totalCents, ownerCents, receivableCents}}` |
| `GET /api/export` | — | `{app: "todocontrole", version: 2, schema: 1, exportedAt, data: {accounts, cards, ..., goals, settings}}` |
| `GET /api/export/transactions.csv` | — | CSV `;` com valores pt-BR |
| `POST /api/import/backup` | `{backup, mode: merge\|replace, confirm: "SUBSTITUIR TUDO" (replace)}` | `{mode, inserted: {tabela: n}}` — valida tudo e grava numa transação |
| `POST /api/import/statement` | `{content, format?: ofx\|csv, accountId\|cardId, categoryId?, invertSign?, dryRun = true}` | `{dryRun, total, toImport, duplicates, created, errors, rows: [{date, description, amountCents, type, fitId?, duplicate, reason}]}` |
| `POST /api/import/legacy` | `{state: <JSON do app antigo, version 3>, dryRun = true}` | `{dryRun, report: {counts, skipped, warnings}}` — 409 na segunda importação |
| `GET /api/telegram/status` | — | `{linked, chatId, linkedAt}` |

Bot: `/resumo`, `/fatura [cartão]`, `/orcamento`, `/hoje` (além de `/proximo`, `/devendo`, `/saldo`, `/desfazer`). O cron diário (09:00) gera recorrências e avisa vencimentos D-1 (recorrências e faturas), orçamento em 80%/100% (uma vez por categoria/mês) e, às segundas, o resumo semanal.

## Variáveis de ambiente

Todas estão em [`.env.example`](.env.example). Obrigatória: `AUTH_PASSWORD_HASH`. Opcionais: `TELEGRAM_BOT_TOKEN` e `TELEGRAM_WEBHOOK_SECRET` (bot), `LLM_BASE_URL`, `LLM_MODEL` e `LLM_API_KEY` (IA compatível com OpenAI). Sem IA, ou se ela falhar, o parser determinístico do `core` é usado.

## Qualidade e testes

```bash
npm run lint        # ESLint + Prettier
npm run typecheck   # tsc --noEmit em todos os pacotes
npm test            # Vitest (core com cobertura ≥ 95% exigida; API com SQLite em memória)
```

Migrações: edite `apps/api/src/db/schema.ts` e rode `npm run db:generate -w @todocontrole/api`. Elas são aplicadas sozinhas quando a API sobe.

## Deploy na VPS (Ubuntu 24.04 ARM64)

```bash
# 1. código e segredos
git clone <repo> /opt/todocontrole && cd /opt/todocontrole
cp .env.example .env && chmod 600 .env   # preencha os valores reais

# 2. API (porta só em 127.0.0.1:8095; limites 512 MB / 1 CPU / 200 PIDs)
chmod +x deploy/deploy.sh deploy/backup.sh
./deploy/deploy.sh "$(git rev-parse --short HEAD)"
curl -s http://127.0.0.1:8095/health

# 3. nginx + TLS
sudo cp deploy/nginx-todocontrole.conf /etc/nginx/sites-available/todocontrole
sudo ln -s /etc/nginx/sites-available/todocontrole /etc/nginx/sites-enabled/
sudo certbot --nginx -d todocontrole.161.153.104.121.sslip.io
sudo nginx -t && sudo systemctl reload nginx
# o conf limita /api/auth/login a 5 req/min por IP (burst 5) e aceita uploads de até 10 MB

# 4. webhook do Telegram
curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -d url=https://todocontrole.161.153.104.121.sslip.io/webhooks/telegram \
  -d secret_token="$TELEGRAM_WEBHOOK_SECRET" \
  -d 'allowed_updates=["message","callback_query"]'

# 5. backup diário (retém 14)
sudo apt-get install -y sqlite3
sudo chmod +x deploy/backup.sh
echo '15 3 * * * root /opt/todocontrole/deploy/backup.sh >> /var/log/todocontrole-backup.log 2>&1' | sudo tee /etc/cron.d/todocontrole-backup
sudo install -m 644 deploy/logrotate-todocontrole /etc/logrotate.d/todocontrole
sudo logrotate -d /etc/logrotate.d/todocontrole   # simulação
```

Cópia externa cifrada (rclone + crypt) e alerta de backup (healthchecks.io / Uptime Kuma): veja [deploy/offsite-backup.md](deploy/offsite-backup.md).

### Atualizar e voltar versão

```bash
git pull
./deploy/deploy.sh "$(git rev-parse --short HEAD)"
```

O `deploy.sh` roda o backup, faz o build com a tag `todocontrole-api:<sha>` (e `latest`), sobe o container e espera o healthcheck ficar `healthy` por até 60 s. Se falhar, volta sozinho para a tag registrada em `deploy/.last-good-tag` e sai com erro. No sucesso, grava a nova tag, mantém só as 3 imagens mais recentes e limpa o cache de build com mais de 7 dias.

Rollback manual para uma imagem já construída:

```bash
docker image ls todocontrole-api
IMAGE_TAG=<tag> docker compose -f deploy/docker-compose.yml up -d --no-build
echo <tag> > deploy/.last-good-tag
```

As migrações só avançam: se o esquema mudou entre as versões, restaure também um backup de `/var/backups/todocontrole`.

Pareamento do bot: no app, `POST /api/telegram/pairing-code` gera um código de 8 caracteres, válido por 10 minutos e com no máximo 5 tentativas. Envie `/start CÓDIGO` ao bot. Para revogar: `DELETE /api/telegram/connection`.
