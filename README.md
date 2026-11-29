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

# 2. API (porta só em 127.0.0.1:8095)
docker compose -f deploy/docker-compose.yml up -d --build
curl -s http://127.0.0.1:8095/health

# 3. nginx + TLS
sudo cp deploy/nginx-todocontrole.conf /etc/nginx/sites-available/todocontrole
sudo ln -s /etc/nginx/sites-available/todocontrole /etc/nginx/sites-enabled/
sudo certbot --nginx -d todocontrole.161.153.104.121.sslip.io
sudo nginx -t && sudo systemctl reload nginx

# 4. webhook do Telegram
curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -d url=https://todocontrole.161.153.104.121.sslip.io/webhooks/telegram \
  -d secret_token="$TELEGRAM_WEBHOOK_SECRET" \
  -d 'allowed_updates=["message","callback_query"]'

# 5. backup diário (retém 14)
sudo apt-get install -y sqlite3
sudo chmod +x deploy/backup.sh
echo '15 3 * * * root /opt/todocontrole/deploy/backup.sh >> /var/log/todocontrole-backup.log 2>&1' | sudo tee /etc/cron.d/todocontrole-backup
```

Para atualizar: `git pull && docker compose -f deploy/docker-compose.yml up -d --build`. Para voltar uma versão: `git checkout <commit>` e rode o mesmo comando. As migrações só avançam, então restaure um backup se o esquema mudou.

Pareamento do bot: no app, `POST /api/telegram/pairing-code` gera um código de 8 caracteres, válido por 10 minutos e com no máximo 5 tentativas. Envie `/start CÓDIGO` ao bot. Para revogar: `DELETE /api/telegram/connection`.
