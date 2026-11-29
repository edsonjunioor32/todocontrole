# Prompt Mestre de Implementação - Todo Controle 2.0

## 1. Contexto e objetivo

O **Todo Controle** é um PWA de finanças pessoais de um único usuário. Hoje ele roda como site estático (HTML/JS/CSS escritos à mão em `dist/`), com os dados no `localStorage`. Um Cloudflare Worker com D1 recebe lançamentos de um bot do Telegram.

O objetivo é transformar o app em uma ferramenta confiável para o uso diário, capaz de **substituir o Mobills**. São três pilares:

1. **Lançar por texto livre no Telegram**, com interpretação por IA, confirmação e gravação automática na nuvem.
2. **Separar as despesas de terceiros** feitas nos cartões do titular (esposa, mãe e irmão), com divisão parcial e contas a receber.
3. **Corrigir a lógica financeira**: fechamento de fatura, parcelamento, arredondamento e saldos.

O titular é o único usuário. Os dados começam do zero, sem migração.

## 2. Problema e contexto

- O titular usa o Mobills digitando cada lançamento à mão e não consegue manter a constância.
- Ele empresta os cartões para a esposa, a mãe e o irmão. As faturas misturam despesas dele com as de terceiros. Hoje isso é separado por categoria, o que mistura **o que** foi gasto com **quem** gastou.
- Ele divide despesas da casa com a esposa (por exemplo, metade do mercado).
- Ele não usa o Todo Controle porque o app "não está pronto". A revisão do código confirmou os motivos:
  - **Parcelamento manual multiplica o valor**: cada parcela recebe o valor total (`dist/app.js`, envio do formulário de lançamento, por volta da linha 2558).
  - **O dia de fechamento do cartão nunca entra no cálculo**: a fatura é sempre o mês da compra.
  - **Dados de exemplo misturados aos reais**: `normalize` repõe os exemplos e um JSON corrompido sobrescreve os dados com o estado padrão.
  - **Não há restauração de backup** e não há sincronização entre dispositivos.
  - **`addMonths` desliza a data** (31/01 + 1 mês = 03/03), os valores são somados como float e lançamentos pendentes entram no saldo.
  - **O bot escolhe cartão por substring e cai no primeiro da lista** quando não reconhece o cartão.
  - **O Worker não tem proteção contra abuso**: o código de pareamento pode ser tentado sem limite, não há limite de requisições, a comparação do segredo não é em tempo constante e o `raw_text` fica guardado para sempre.
  - **O Worker usa a data em UTC**, então lançamentos depois das 21h caem no dia seguinte.
  - **Manutenção difícil**: funções duplicadas, parser duplicado entre app e Worker, monólito de 2.656 linhas, nenhum teste e deploy manual do Worker.

## 3. Objetivos de negócio

- Registrar uma despesa em **menos de 10 segundos** pelo Telegram.
- Ter **o valor correto de cada fatura** e **a parte do titular** em cada fatura.
- Saber, a qualquer momento, **quanto cada pessoa deve** e cobrar de forma simples.
- Saber **quanto já gastou no mês** e **quanto vai pagar no próximo mês**.
- Abandonar o Mobills em até 30 dias de uso.

## 4. Público-alvo, usuários e stakeholders

| Papel | Quem | Acesso |
|---|---|---|
| Titular | Único usuário | App (PWA) e bot do Telegram |
| Terceiros | Esposa, mãe e irmão | Nenhum acesso. Recebem os resumos de cobrança que o titular encaminha |
| Operador | O próprio titular | Painel do Cloudflare e GitHub |

Volume esperado: de 5 a 30 lançamentos por dia, de 3 a 6 cartões, de 2 a 5 contas e de 3 a 5 pessoas.

## 5. Premissas e restrições

- **Usuário único.** Não há multi-tenancy, mas o modelo de dados tem `owner_id` para não fechar portas no futuro.
- **Custo zero ou quase zero**: planos gratuitos do Cloudflare (Pages, Workers, D1, Workers AI, Access, Cron Triggers e R2).
- **Dados começam do zero.** Não há migração do `localStorage`.
- **Telegram é o canal agora.** O WhatsApp fica para depois, quando houver um segundo número. O backend nasce preparado para vários canais.
- **IA gratuita**, atrás de uma interface agnóstica a provedor.
- **Moeda BRL, idioma pt-BR, fuso `America/Sao_Paulo`** em todas as regras de data.
- **Preservar o código atual antes de reescrever**: commitar as alterações locais pendentes e criar a tag `legacy-v1`.

## 6. Requisitos funcionais

### 6.1 Cadastros

- **Contas**: nome, tipo (corrente, poupança, carteira, investimento), saldo inicial e cor.
- **Cartões**: nome, bandeira, limite, dia de fechamento, dia de vencimento, conta de pagamento padrão, cor e **apelidos** (por exemplo, "nu", "roxinho").
- **Categorias e subcategorias**: conjunto padrão em pt-BR que o usuário pode editar, com ícone, cor e apelidos.
- **Pessoas**: o "Eu" vem por padrão e não pode ser removido. As demais pessoas (esposa, mãe, irmão) têm nome, apelidos ("esposa", "mulher", nome próprio), chave Pix opcional e um cartão padrão opcional.

### 6.2 Lançamentos

- **Tipos**: receita, despesa, transferência entre contas, pagamento de fatura (transferência de conta para cartão) e estorno ou crédito no cartão.
- **Campos**: descrição, valor total em centavos, data, conta ou cartão, categoria, status (pago ou pendente), tags, observação e origem (app, Telegram, recorrência ou importação).
- **Responsável e divisão (splits)**: cada lançamento tem um ou mais `splits` `{pessoa, valor}`, e a soma dos splits é exatamente o valor total.
  - Atalhos: "100% eu", "100% de outra pessoa", "metade com X", percentual livre ou valor livre.
  - O resto dos centavos de uma divisão vai para o titular.
- **Parcelamento**:
  - Uma compra de N parcelas gera um **grupo de parcelamento** com N lançamentos.
  - O valor é dividido em centavos e o resto vai para a primeira parcela.
  - Cada parcela vai para a fatura certa, de acordo com as regras de fechamento.
  - O grupo pode ser editado ou excluído inteiro ("esta", "esta e as próximas" ou "todas"), e as parcelas restantes podem ser antecipadas.
- **Pagamento de fatura** não é despesa: é transferência, para não contar o gasto duas vezes.
- **Saldo de conta** considera só lançamentos pagos. Os pendentes aparecem como "previsto".

### 6.3 Faturas de cartão

- **Regra de fechamento**: compra com data **até** o dia de fechamento entra na fatura que vence no ciclo atual. Compra **depois** do fechamento vai para a fatura seguinte.
  - Se o mês não tiver o dia de fechamento (por exemplo, dia 31), usa-se o último dia do mês.
- **Ajustes manuais**: alterar a data de fechamento ou de vencimento de uma fatura específica e mover um lançamento para outra fatura.
- **Status**: aberta, fechada, paga, parcialmente paga e vencida.
- **Pagamento parcial**: o saldo restante vira um item "saldo anterior" na fatura seguinte. Os juros podem ser lançados manualmente como despesa.
- **Estornos e créditos** abatem a fatura.
- **Visão da fatura**:
  - total;
  - **parte do titular**;
  - parte de cada pessoa;
  - limite disponível;
  - dias até o fechamento e até o vencimento.

### 6.4 Contas a receber (acerto com terceiros)

- No fechamento de cada fatura, o app gera um **valor a receber por pessoa** com a soma dos splits dela, incluindo a esposa.
- **Status**: pendente, parcial ou recebido.
- O recebimento é registrado com valor, data e conta de destino. Ele **não conta como receita** nos relatórios. Conta como reembolso.
- **Resumo de cobrança**: no fechamento da fatura, o app gera um texto pronto para copiar e encaminhar, com os itens, o total e a chave Pix do titular.
- Há também um extrato por pessoa e um histórico.

### 6.5 Recorrências

- Cada regra tem frequência (mensal, semanal ou anual), dia, valor estimado, conta ou cartão, categoria, splits e datas de início e fim.
- A recorrência gera um lançamento **pendente** com o valor previsto. O titular confirma o valor real no app ou no bot.

### 6.6 Orçamento

- Orçamento mensal por categoria ou subcategoria, considerando **somente a parte do titular**.
- Barra de progresso e alertas no Telegram em 80% e 100%, que podem ser ligados ou desligados por categoria.

### 6.7 Tela inicial

Resumo combinado, com cartões que podem ser recolhidos e reordenados, nesta ordem:

1. Saldo disponível nas contas.
2. Gastos do titular no mês em relação ao orçamento.
3. Faturas abertas, com a separação entre a parte do titular e a de terceiros.
4. O que cada pessoa deve.
5. Vencimentos e lembretes dos próximos 7 dias.
6. Botão de lançamento rápido.

### 6.8 Bot do Telegram

- **Lançamento por texto livre**, por exemplo "mercado 230 nubank metade esposa", "uber 23,90", "tênis 600 em 3x no xp pra mãe" ou "salário 5000 itaú".
  - O bot responde com um resumo e os botões **✅ Confirmar / ✏️ Corrigir / ↩️ Desfazer**.
  - Nada é gravado sem confirmação.
  - Em caso de ambiguidade (cartão, conta, categoria ou pessoa), o bot mostra botões com as opções antes de mostrar o ✅.
- **Comandos fixos**: `/resumo`, `/fatura [cartão]`, `/saldo`, `/devendo`, `/orcamento`, `/hoje`, `/proximo` e `/desfazer`.
- **Consultas em linguagem natural**, mapeadas para um conjunto fechado de intenções (ver 10.3), por exemplo "quanto gastei com mercado esse mês?" e "quanto minha mãe me deve?".
- **Edição pelo chat**, por exemplo "muda o último pra lazer" ou "apaga o mercado de ontem", sempre com confirmação por botão.
- **Retorno a cada lançamento confirmado**: uma linha como `Mês: R$ 1.840 de R$ 3.000 · Próx. mês: R$ 2.900 (sua parte)`.
- **Avisos agendados**, às 9h por padrão e com horário configurável:
  - vencimento de contas e recorrências (D-1, com botões ✅ Paguei / ✏️ Valor);
  - fechamento e vencimento de faturas;
  - orçamento em 80% e 100%;
  - **resumo semanal** às segundas, com o gasto do mês até ali e a projeção do próximo mês;
  - **resumo no fechamento de cada fatura**: total, parte do titular e quanto cada pessoa deve.
- **Projeção "vou pagar no próximo mês"**: soma das faturas que vencem no próximo mês (incluindo parcelas futuras), mais recorrências e contas previstas, menos o que terceiros vão reembolsar. Mostrar `Total a pagar · Sua parte · A receber`.
- Só o `chat_id` vinculado pode usar o bot. Qualquer outro chat recebe uma recusa genérica.

### 6.9 Importação, exportação e backup

- **Exportação**: JSON completo e CSV de lançamentos.
- **Restauração**: importação do JSON completo, com validação e pré-visualização.
- **Importação de OFX/QFX/CSV**: mantém o recurso atual, com eliminação de duplicados por hash (data + valor + descrição normalizada).
- **Fase 2**:
  - importação de CSV do Mobills;
  - leitura de fatura em PDF ou imagem e de fotos de comprovante, com o NuExtract 2.0.

## 7. Requisitos não funcionais

- **Correção financeira**:
  - todo valor é um **inteiro em centavos**;
  - não pode haver nenhuma soma em float;
  - a soma dos splits é igual ao total e a soma das parcelas é igual ao total.
- **Datas**: todas as regras usam `America/Sao_Paulo`. As datas são guardadas como `YYYY-MM-DD` e os horários como ISO com fuso.
- **Latência**:
  - resposta do bot em menos de 4 s no p95, incluindo a IA;
  - telas do app em menos de 300 ms com dados já carregados.
- **Offline**: leitura do cache e **fila offline só para novos lançamentos** (IndexedDB, com ID gerado no cliente e envio idempotente). Editar e excluir exigem conexão.
- **Disponibilidade**: igual à do Cloudflare. Se a IA falhar, o bot cai para um parser de regras simples e pede confirmação.
- **Auditabilidade**: toda alteração gera um registro em `audit_log` (quem: app ou bot; o quê; antes e depois).
- **Custo**: R$ 0 por mês no uso previsto.
- **Acessibilidade**: alvos de toque de 44 px ou mais, contraste AA e navegação por teclado.

## 8. Arquitetura recomendada

```
[PWA Svelte (Cloudflare Pages)] --HTTPS + Cloudflare Access--> [Worker API (Hono)]
[Telegram] --webhook + secret--> [Worker: /webhooks/telegram]
[Worker] --> [D1 (fonte da verdade)]
[Worker] --> [Provedor de IA (interface agnóstica): Workers AI | HF | NIM | Ollama via Tunnel]
[Cron Trigger] --> [Worker: lembretes, fechamento de faturas, resumos, backup R2, limpeza]
```

- **Monorepo** (pnpm workspaces):
  - `packages/core`: domínio puro em TypeScript, sem I/O. Concentra centavos, datas, regras de fechamento, parcelamento, splits, projeção, contas a receber, resolução de apelidos e os esquemas Zod.
  - `apps/api`: Worker com Hono, Drizzle para o D1, adaptadores de canal (Telegram agora, WhatsApp depois), adaptadores de IA e handlers do cron.
  - `apps/web`: PWA em Svelte (SvelteKit em modo estático ou Svelte com Vite), com service worker e fila em IndexedDB. Usa o visual atual de `dist/styles.css` como referência.
- **O núcleo é a fonte única das regras.** A API valida e calcula com o `core`, e o app usa o `core` para pré-visualizar.
- **Pipeline de lançamento por mensagem**:
  1. Mensagem recebida.
  2. Eliminação de duplicados pelo `update_id`.
  3. IA com JSON Schema, recebendo o contexto (cartões, contas, categorias, pessoas e apelidos).
  4. Validação Zod.
  5. Resolução de entidades no backend.
  6. Cálculo de fatura, parcelas e splits no `core`.
  7. Rascunho `pending_confirmation` gravado no D1.
  8. Botões enviados.
  9. Ao confirmar, o rascunho é transformado em lançamentos dentro de uma transação.
- **A IA nunca calcula valores derivados nem acessa o banco.** Ela só extrai os campos e a intenção.

## 9. Stack tecnológica sugerida

| Camada | Escolha |
|---|---|
| Linguagem | TypeScript (strict) |
| Frontend | Svelte (com SvelteKit estático ou Vite), PWA com service worker próprio |
| API | Hono sobre Cloudflare Workers |
| Banco | Cloudflare D1 com Drizzle ORM e migrações Drizzle Kit |
| Validação | Zod (esquemas compartilhados e geração de JSON Schema para a IA) |
| IA | Interface `LLMProvider` compatível com o padrão OpenAI Chat Completions. Provedor inicial: Workers AI |
| Agendamento | Cloudflare Cron Triggers |
| Backup | D1 Time Travel e exportação semanal para R2 |
| Autenticação | Cloudflare Access (e-mail do titular) |
| Testes | Vitest, `@cloudflare/vitest-pool-workers` e Playwright |
| Qualidade | ESLint, Prettier e `tsc --noEmit` |
| CI/CD | GitHub Actions com Wrangler |

## 10. Dados, integrações e fluxos

### 10.1 Modelo de dados (D1)

Todas as tabelas têm `id TEXT` (ULID), `owner_id`, `created_at`, `updated_at` e `deleted_at` (exclusão lógica). Valores são inteiros em centavos (`*_cents INTEGER`).

- `accounts`: `name`, `type`, `opening_balance_cents`, `color`, `archived`.
- `cards`: `name`, `brand`, `limit_cents`, `closing_day`, `due_day`, `payment_account_id`, `color`, `archived`.
- `categories`: `name`, `parent_id`, `kind` (receita ou despesa), `icon`, `color`, `budget_alerts`.
- `people`: `name`, `is_self`, `pix_key`, `default_card_id`.
- `aliases`: `entity_type` (card, account, category, person), `entity_id`, `alias_normalized` (único por tipo).
- `invoices`: `card_id`, `reference_month`, `closing_date`, `due_date`, `status`, `manual_override`, `carried_balance_cents`.
- `transactions`: `type`, `description`, `amount_cents`, `date`, `account_id`, `card_id`, `invoice_id`, `category_id`, `status`, `installment_group_id`, `installment_number`, `installment_count`, `recurrence_id`, `source`, `source_ref`, `transfer_peer_id`, `note`.
- `transaction_splits`: `transaction_id`, `person_id`, `amount_cents`.
- `installment_groups`: `description`, `total_cents`, `count`, `first_date`, `card_id`.
- `receivables`: `person_id`, `invoice_id`, `amount_cents`, `received_cents`, `status`.
- `receivable_payments`: `receivable_id`, `amount_cents`, `date`, `account_id`.
- `recurrences`: `rule` (freq, day), `estimated_cents`, `account_id`, `card_id`, `category_id`, `splits_json`, `start_date`, `end_date`, `last_generated`.
- `budgets`: `category_id`, `month`, `limit_cents`.
- `channel_connections`: `channel` (telegram ou whatsapp), `external_id`, `linked_at`, `status`.
- `inbound_messages`: `channel`, `external_message_id` (único), `raw_text`, `parsed_json`, `status`, `received_at`, `purge_after`.
- `drafts`: `inbound_message_id`, `payload_json`, `status` (pending, confirmed, cancelled, expired), `expires_at`.
- `settings`: `notification_time`, `timezone`, `weekly_summary`, `pix_key`.
- `audit_log`: `actor` (web, bot, cron), `entity`, `entity_id`, `action`, `before_json`, `after_json`.

Índices em `transactions(date)`, `transactions(invoice_id)`, `transactions(installment_group_id)`, `transaction_splits(person_id)` e `aliases(entity_type, alias_normalized)`.

### 10.2 Contrato da IA (extração)

```json
{
  "intent": "create_transaction",
  "type": "expense",
  "description": "Mercado",
  "amount_cents": 23000,
  "date": "2026-11-28",
  "payment": { "kind": "card", "hint": "nubank" },
  "installments": 1,
  "category_hint": "mercado",
  "split": [{ "person_hint": "esposa", "percent": 50 }],
  "confidence": { "amount": 0.98, "payment": 0.9, "split": 0.85 },
  "missing": []
}
```

- O **backend** resolve as pistas (`*_hint`) pela tabela `aliases` usando busca normalizada (minúsculas, sem acento) e depois fuzzy.
- Se houver mais de um candidato acima do limiar, ou nenhum, o rascunho vai para `needs_choice` e o bot mostra botões com as opções.
- Os valores do titular e de terceiros, a fatura e as parcelas são **sempre calculados no `core`**.

### 10.3 Intenções suportadas (conjunto fechado)

`create_transaction`, `query_month_spend`, `query_next_month`, `query_invoice`, `query_balance`, `query_receivables`, `query_budget`, `edit_last`, `delete_transaction`, `confirm_recurrence_value` e `unknown`. Uma intenção `unknown` gera uma resposta de ajuda com exemplos.

### 10.4 Interface `LLMProvider`

```ts
interface LLMProvider {
  extract<T>(input: { system: string; user: string; jsonSchema: object }): Promise<T>;
}
```

- Implementações: `WorkersAIProvider` (padrão) e `OpenAICompatibleProvider` (baseURL e chave configuráveis), que cobre Hugging Face Inference Providers, NVIDIA NIM e Ollama exposto por Cloudflare Tunnel.
- O provedor é escolhido pelas variáveis `LLM_PROVIDER`, `LLM_MODEL`, `LLM_BASE_URL` e o segredo `LLM_API_KEY`.
- Se o provedor falhar, o bot usa o **parser determinístico** do `core`.
- A temperatura é 0. Há um *timeout* de 3 s e uma nova tentativa.

### 10.5 Fluxos-chave

- **Pareamento do Telegram**:
  - Pelo app autenticado, o titular gera um código de uso único (8 caracteres, válido por 10 min, no máximo 5 tentativas e com limite de requisições).
  - O titular envia `/start CÓDIGO` ao bot, que vincula o `chat_id`.
  - O app permite revogar o vínculo.
- **Fechamento de fatura** (cron diário): muda o status para `closed`, gera os `receivables`, envia o resumo e o texto de cobrança e calcula o saldo que passa para a fatura seguinte quando o pagamento foi parcial.
- **Sincronização do app**: `GET /api/changes?since=<cursor>` retorna o que mudou. A fila offline envia `POST /api/transactions` com o ID do cliente como chave de idempotência.

## 11. Segurança, privacidade e compliance

- **Cloudflare Access** protege o app e a rota `/api/*`, liberando só o e-mail do titular. O Worker valida o JWT do Access (`Cf-Access-Jwt-Assertion`) em toda requisição da API.
- **Webhook do Telegram**: valida o `X-Telegram-Bot-Api-Secret-Token` com comparação em tempo constante e aceita só o `chat_id` vinculado.
- **Segredos** (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `LLM_API_KEY`) ficam só em `wrangler secret`. Nunca vão para o repositório nem para o cliente.
- **Limite de requisições** no pareamento, no webhook e na API, com Durable Object ou a regra de rate limiting do Cloudflare.
- **Validação Zod** de toda entrada, consultas parametrizadas e nenhum `innerHTML` com dado do usuário.
- **CSP restritiva**, `X-Content-Type-Options`, `Referrer-Policy` e `Permissions-Policy`.
- **LGPD e minimização**:
  - de terceiros, guardar só nome, apelidos e chave Pix opcional;
  - `inbound_messages.raw_text` é apagado após 90 dias (cron);
  - os logs não registram valores nem texto de mensagens.
- **Exclusão total**: uma opção "Apagar todos os meus dados" com dupla confirmação.
- **Privacidade da IA**: com um provedor fora do Cloudflare, enviar só o texto da mensagem e os nomes ou apelidos necessários. Não enviar saldos nem histórico. Antes de ativar um provedor externo, documentar os termos de uso de dados dele.

## 12. Estratégia de entrega e operação

- **Ambientes**:
  - `preview`: um Worker, um D1 e um Pages de preview, com bot de teste separado;
  - `production`.
- **CI** (em PRs): `pnpm lint`, `pnpm typecheck`, `pnpm test`, testes do Worker e Playwright nos fluxos críticos.
- **CD** (merge na `main`): aplicar as migrações D1 (`wrangler d1 migrations apply`), fazer o deploy do Worker e do Pages e registrar o webhook do Telegram idempotentemente.
- **Rollback**: `wrangler rollback` para o Worker, rollback do deploy no Pages e D1 Time Travel para os dados.
- **Migrações apenas aditivas**. Mudanças destrutivas são feitas em duas etapas.
- **Documentação**: `README.md` com o setup local, segredos, deploy e como trocar o provedor de IA. Ele substitui o `TELEGRAM_SETUP.md`.

## 13. Observabilidade, suporte e evolução

- **Logs estruturados** (Workers Logs) com `request_id`, rota, latência, provedor de IA, `intent` e `confidence`. Os logs não incluem dados financeiros.
- **Métricas próprias** numa tabela `metrics_daily`:
  - mensagens recebidas;
  - taxa de confirmação sem correção (qualidade da IA);
  - quantas vezes o parser de regras foi usado no lugar da IA;
  - erros.
- **Alerta de erro**: falhas repetidas (do webhook, do cron ou da IA) geram uma mensagem ao próprio titular no Telegram, com *throttle*.
- **Tela "Saúde do sistema"** no app: último cron executado, último backup, provedor de IA ativo e taxa de acerto.

## 14. Riscos, trade-offs e mitigação

| Risco | Mitigação |
|---|---|
| A IA gratuita interpreta errado | Confirmação obrigatória, contexto de apelidos, conjunto de avaliação e troca de provedor por configuração |
| Os limites gratuitos mudam (Workers AI, NIM, HF) | Interface agnóstica e parser de regras como plano B |
| Regra de fechamento varia entre bancos | Ajuste manual por fatura e possibilidade de mover lançamentos |
| Reescrita longa atrasa o uso | Roadmap com MVP utilizável na fase 1 |
| Perda de dados | D1 Time Travel, exportação semanal para R2 e exportação e restauração JSON |
| A sessão do Access expira no celular | Sessão longa configurada no Access. Passkeys na fase 3 |
| Dados de terceiros (LGPD) | Minimização, retenção de 90 dias para mensagens e exclusão total |

## 15. Roadmap sugerido

- **Fase 0, preparação**:
  - commitar o estado local atual e criar a tag `legacy-v1`;
  - criar o monorepo, o CI e os ambientes;
  - migrar o deploy para o Cloudflare Pages com Access.
- **Fase 1, MVP utilizável** (substitui o Mobills):
  - `core` com os testes;
  - cadastros, lançamentos, splits, parcelamento e faturas com fechamento, status e ajuste manual;
  - tela inicial;
  - bot com lançamento por IA, confirmação e desfazer;
  - comandos fixos;
  - exportação e restauração.
- **Fase 2, rotina automatizada**:
  - contas a receber e resumo de cobrança;
  - recorrências pendentes e lembretes;
  - orçamento com alertas;
  - resumo semanal e projeção do próximo mês;
  - pagamento parcial e rolagem de saldo;
  - consultas e edição em linguagem natural;
  - fila offline.
- **Fase 3, evolução**:
  - NuExtract para faturas e comprovantes;
  - importação do Mobills;
  - passkeys;
  - canal WhatsApp (Cloud API) quando houver um segundo número;
  - relatórios avançados.

## 16. Decisões consolidadas

| # | Decisão | Justificativa | Descartadas | Trade-off aceito |
|---|---|---|---|---|
| 1 | Responsável por lançamento com divisão parcial | Separa "o quê" de "quem" e cobre as despesas da casa divididas com a esposa | Categoria de terceiros, terceiros usando o app | Informar o responsável (ajudado por padrão e IA) |
| 2 | Usuário único | Escopo enxuto | Multiusuário | Terceiros sem acesso |
| 3 | D1 como fonte da verdade com cache local | Habilita o bot autônomo, vários dispositivos e backup | Continuar local, Supabase ou Firebase | Autenticação e sincronização |
| 4 | Começar do zero | Sem dados reais a migrar | Migração do localStorage | Nenhum |
| 5 | Telegram agora, WhatsApp depois | Não há um segundo chip | WhatsApp oficial ou não oficial agora | Canal não preferido por enquanto |
| 6 | IA para interpretar e backend para validar e calcular | Flexibilidade com correção financeira | Só regex | Dependência de um provedor de IA |
| 7 | Interface de IA agnóstica, começando pela Workers AI | Gratuita, privada e permite trocar por HF, NIM ou Ollama | Provedor fixo | Pequena camada de abstração |
| 8 | Fatura com ciclo de vida completo | Reflete a realidade dos cartões | Só regra de fechamento | Mais regras e testes |
| 9 | Contas a receber por fatura com resumo de cobrança | Controle preciso sem inflar a receita | Receita simples | Mais telas |
| 10 | Cloudflare Access e Cloudflare Pages | Segurança forte com custo zero | Passkey própria, senha | Sair do GitHub Pages |
| 11 | Fila offline só para novos lançamentos | Cobre o uso real com baixo risco | Só online, local-first | Editar exige conexão |
| 12 | Monorepo TypeScript com Hono, Drizzle e Svelte e pacote `core` | Regras testadas num único lugar | Manter JS puro sem build | Reescrita e etapa de build |
| 13 | Recorrência pendente com lembretes | Funciona para contas fixas e variáveis | Gerar como paga | Um toque por conta variável |
| 14 | Tela inicial com resumo combinado | Tudo o que importa numa tela | Foco único | Exige cuidado de design |
| 15 | Orçamento por categoria com alertas, só com a parte do titular | Controle no momento do gasto | Orçamento 50/30/20 | Possível ruído (alertas podem ser desligados) |
| 16 | Bot com comandos, linguagem natural e edição pelo chat | Usar o bot como assistente completo | Só lançar | Mais intenções para testar |
| 17 | Resumo semanal, retorno a cada lançamento e resumo no fechamento | Visibilidade de "já gastei" e "vou pagar" | Só sob demanda | Respostas mais longas |
| 18 | Valores em centavos e fuso `America/Sao_Paulo` | Elimina erros de float e de UTC | Float, UTC | Conversões na interface |
| 19 | Pagamento de fatura como transferência | Evita contar o gasto duas vezes | Pagamento como despesa | Nenhum |
| 20 | Backup com D1 Time Travel, R2 semanal e JSON | Recuperação em camadas | Só exportação manual | Uso de R2 (gratuito no volume previsto) |
| 21 | Retenção de 90 dias para mensagens brutas | LGPD e minimização | Retenção indefinida | Perde o texto original antigo |
| 22 | Avisos às 9h, configuráveis | Valor padrão sensato | Horário fixo | Nenhum |

## 17. Plano de execução

1. **Preservar o legado**
   - Objetivo: não perder o estado atual.
   - Entregável: commit das alterações locais pendentes (`dist/app.js`, `dist/server/index.js`, `dist/styles.css`, `TELEGRAM_SETUP.md`) e tag `legacy-v1`.
   - Dependências: nenhuma.
   - Critério de pronto: `git status` limpo e tag publicada.
   - Como validar: `git tag --list` e o histórico mostram a tag.
2. **Montar o monorepo e o CI**
   - Objetivo: criar a base do projeto.
   - Entregável: `pnpm-workspace.yaml`, `packages/core`, `apps/api`, `apps/web`, configurações de TypeScript, ESLint e Prettier e o workflow do GitHub Actions (lint, typecheck e testes). O `dist/` atual vai para `legacy/`.
   - Dependências: tarefa 1.
   - Critério de pronto: o CI passa com projetos vazios.
   - Como validar: execução verde em um PR.
3. **Implementar o `core` com testes primeiro**
   - Objetivo: concentrar as regras financeiras.
   - Entregável: módulos `money` (centavos e formatação BRL), `dates` (somar meses sem deslizar, fuso), `invoice` (fatura de uma compra, datas de fechamento e vencimento), `installments`, `splits`, `projection`, `receivables`, `aliases` (normalização e fuzzy) e os esquemas Zod.
   - Dependências: tarefa 2.
   - Critério de pronto: cobertura de 95% ou mais no `core` e todos os casos de borda da seção 19 passando.
   - Como validar: `pnpm --filter core test`.
4. **Criar o esquema D1 e as migrações Drizzle**
   - Objetivo: estrutura de dados da seção 10.1.
   - Entregável: esquema Drizzle e migrações geradas.
   - Dependências: tarefa 3.
   - Critério de pronto: as migrações aplicam em preview.
   - Como validar: `wrangler d1 migrations apply` em preview, com as tabelas listadas.
5. **Construir a API (Hono)**
   - Objetivo: CRUD das entidades, lançamentos com splits e parcelas, faturas (consulta, ajuste, pagamento), recebíveis, recorrências, orçamentos, `/api/changes`, exportação e restauração.
   - Entregável: Worker com validação do JWT do Access.
   - Dependências: tarefa 4.
   - Critério de pronto: testes de integração passando com `vitest-pool-workers`.
   - Como validar: suíte da API verde.
6. **Implementar a camada de IA e o parser determinístico**
   - Objetivo: interpretar mensagens com segurança.
   - Entregável: `LLMProvider`, `WorkersAIProvider`, `OpenAICompatibleProvider`, prompt de sistema com o contexto, JSON Schema gerado do Zod, parser de regras como plano B e um conjunto de avaliação com 60 ou mais frases reais em pt-BR.
   - Dependências: tarefa 3.
   - Critério de pronto: 90% ou mais dos campos corretos no conjunto de avaliação com o provedor padrão.
   - Como validar: script `pnpm eval:parser` gera o relatório.
7. **Construir o bot do Telegram**
   - Objetivo: webhook idempotente, pareamento seguro, rascunhos com botões, comandos fixos e intenções.
   - Entregável: adaptador `TelegramChannel` atrás da interface `Channel`.
   - Dependências: tarefas 5 e 6.
   - Critério de pronto: os fluxos "lançar, confirmar", "ambíguo, escolher, confirmar" e "desfazer" funcionam no bot de preview.
   - Como validar: testes com payloads gravados mais um roteiro manual.
8. **Construir o app web (Svelte PWA)**
   - Objetivo: telas de tela inicial, lançamentos, faturas, pessoas e recebíveis, recorrências, orçamento, cadastros, configurações e saúde do sistema, mais a fila offline.
   - Entregável: `apps/web` publicado no Pages com Access.
   - Dependências: tarefa 5.
   - Critério de pronto: os testes Playwright dos fluxos críticos passam.
   - Como validar: `pnpm --filter web test:e2e`.
9. **Configurar cron e notificações**
   - Objetivo: rotinas agendadas.
   - Entregável: fechamento de faturas, geração de recorrências, lembretes, alertas de orçamento, resumo semanal, resumo no fechamento, backup para R2 e limpeza de 90 dias.
   - Dependências: tarefas 5 e 7.
   - Critério de pronto: os handlers testados com o relógio simulado.
   - Como validar: testes de cron e uma execução manual em preview.
10. **Montar o CD e a documentação**
    - Objetivo: deploy automático e reprodutível.
    - Entregável: workflow de deploy (migrações, Worker, Pages e webhook), `README.md` e procedimento de rollback.
    - Dependências: tarefas 2 a 9.
    - Critério de pronto: deploy em produção a partir de um merge.
    - Como validar: o app e o bot respondem em produção.
11. **Fazer o piloto de 2 semanas**
    - Objetivo: uso real em paralelo com o Mobills.
    - Entregável: relatório de divergências e ajustes.
    - Dependências: tarefa 10.
    - Critério de pronto: os totais das faturas batem com as faturas reais por 2 ciclos.
    - Como validar: conferência manual das faturas.

## 18. Critérios de aceite

- **Negócio**: o titular consegue passar um ciclo completo de fatura sem usar o Mobills, com o total e a sua parte batendo com a fatura real.
- **Produto**:
  - "mercado 230 nubank metade esposa" gera 1 lançamento de R$ 230,00 no cartão certo, na fatura certa, com splits de R$ 115,00 e R$ 115,00, depois de uma confirmação;
  - uma compra de R$ 1.200,00 em 12x gera 12 parcelas de R$ 100,00, que somam R$ 1.200,00, em 12 faturas consecutivas;
  - uma compra depois do fechamento cai na fatura seguinte;
  - o resumo de cobrança por pessoa é gerado no fechamento da fatura;
  - `/proximo` retorna total, sua parte e o valor a receber, de forma coerente com as faturas.
- **Técnico**:
  - nenhum valor monetário em float;
  - o `core` com 95% ou mais de cobertura;
  - CI e CD verdes;
  - migrações reprodutíveis.
- **Segurança**:
  - a API retorna 401 sem o JWT do Access;
  - o webhook rejeita um segredo inválido e chats não vinculados;
  - o pareamento é bloqueado depois de 5 tentativas;
  - nenhum segredo no repositório ou no cliente.
- **Operação**:
  - backup semanal visível na tela de saúde;
  - alerta no Telegram depois de falhas repetidas;
  - rollback documentado e testado em preview.

## 19. Estratégia de validação

- **Testes unitários do `core`** com casos de borda obrigatórios:
  - compra no dia do fechamento e no dia seguinte;
  - fechamento no dia 31 em fevereiro;
  - parcelas que começam em 31/01;
  - R$ 100,00 em 3x (33,34 + 33,33 + 33,33);
  - divisão de R$ 0,01;
  - pagamento parcial com saldo passando para a fatura seguinte;
  - estorno maior que a fatura;
  - compra às 23h no horário de Brasília (deve ficar no mesmo dia);
  - apelido ambíguo entre dois cartões.
- **Testes de integração do Worker**: rotas, autenticação do Access simulada, idempotência do webhook e transação de confirmação do rascunho.
- **Avaliação da IA**: conjunto versionado de frases com o resultado esperado, medindo a acurácia por campo e a taxa de casos ambíguos detectados. O mínimo é 90% para passar a ser o provedor padrão.
- **E2E (Playwright)**: cadastros, lançar com divisão, ver a fatura, registrar um recebimento, exportar e restaurar, e lançar offline.
- **Validação manual**: piloto de 2 ciclos comparando com as faturas reais.
- **Revisão de segurança** antes de ir para produção: segredos, CSP, Access, limites de requisições e logs sem dados sensíveis.

## 20. Pendências para execução

- **Acessos**: conta Cloudflare com Pages, Workers, D1, Access e R2 habilitados, e permissão de escrita no repositório GitHub.
- **Bot do Telegram**: token de um bot novo para preview e confirmação do bot de produção.
- **Cadastro inicial** feito pelo titular pelo app depois do deploy: cartões (fechamento, vencimento e apelidos), contas e pessoas (com a chave Pix do titular).
- **Termos da IA**: antes de ativar um provedor externo (NVIDIA NIM ou Hugging Face), o titular confere os termos de uso de dados. Isso não bloqueia o MVP com a Workers AI.

## 21. Referências consultadas

| URL | Data de consulta | Decisão fundamentada |
|---|---|---|
| https://build.nvidia.com/explore/discover | 2026-11-28 | O NIM foi considerado plano B e não o provedor principal: os endpoints em nuvem aparecem como protótipo e há modelos grandes em destaque |
| https://docs.api.nvidia.com/ | 2026-11-28 | Mesma decisão: a documentação apresenta os endpoints como "Prototype with Cloud Endpoints" |
| https://build.nvidia.com/nvidia/nemotron-3.5-lightning-30b-a3b | 2026-11-28 | O Nemotron Lightning foi citado como opção com saída estruturada no `OpenAICompatibleProvider` |
| https://huggingface.co/numind/NuExtract-2.0-2B (informado pelo usuário, não verificado) | 2026-11-28 | O NuExtract 2.0 2B (MIT) foi colocado na fase 3, para faturas e comprovantes |
| https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507 (informado pelo usuário, não verificado) | 2026-11-28 | Candidato para o `OpenAICompatibleProvider` |
| https://huggingface.co/docs/inference-providers/guides/structured-output (informado pelo usuário, não verificado) | 2026-11-28 | Saída sempre com JSON Schema |

**Modo degradado:** os limites dos planos gratuitos e os recursos do Cloudflare (Workers AI, Access, D1 Time Travel, R2, Cron Triggers), da WhatsApp Cloud API e dos provedores Hugging Face e NVIDIA não foram verificados com busca externa neste discovery. Confira tudo na documentação oficial durante a implementação.

## 22. Instruções ao agente implementador

Você vai reconstruir o Todo Controle como um sistema de finanças pessoais de usuário único, com o app PWA no Cloudflare Pages, a API em Cloudflare Workers (Hono), os dados no D1 (Drizzle) e um bot do Telegram que interpreta texto livre com IA.

- **Escopo e ordem**: comece preservando o estado atual (commit das alterações pendentes e tag `legacy-v1`). Siga as fases do roadmap. Entregue primeiro a fase 1, utilizável de ponta a ponta, antes de avançar.
- **Regras financeiras**:
  - implemente todas no `packages/core`, em TypeScript puro, sem I/O e com testes antes do código;
  - todo valor é inteiro em centavos;
  - toda data segue `America/Sao_Paulo`;
  - a soma dos splits e a soma das parcelas são sempre iguais ao total;
  - a fatura de cada compra respeita o dia de fechamento;
  - pagamento de fatura é transferência;
  - saldo considera só lançamentos pagos.
- **IA**:
  - use a interface `LLMProvider` com a Workers AI como padrão e o provedor compatível com o padrão OpenAI configurável por variáveis;
  - exija JSON Schema e temperatura 0;
  - envie como contexto os cartões, contas, categorias, pessoas e apelidos;
  - a IA só extrai campos e a intenção, e nunca calcula valores derivados nem acessa o banco;
  - resolva as entidades no backend e peça escolha quando houver ambiguidade;
  - nada é gravado sem confirmação;
  - se a IA falhar, use o parser determinístico.
- **Canais**: implemente `Channel` com o adaptador do Telegram, de forma que o WhatsApp possa ser adicionado depois sem alterar o domínio. Torne o webhook idempotente pelo identificador da mensagem.
- **Segurança**:
  - Cloudflare Access na frente do app e da API, com validação do JWT no Worker;
  - segredo do webhook comparado em tempo constante;
  - só o `chat_id` vinculado é aceito;
  - pareamento com limite de tentativas e expiração;
  - limites de requisições;
  - validação Zod em toda entrada;
  - CSP restritiva e nada de `innerHTML` com dado do usuário;
  - segredos só em `wrangler secret`;
  - retenção de 90 dias para o texto bruto das mensagens;
  - logs sem dados financeiros.
- **Funcionalidades obrigatórias**: as das seções 6.1 a 6.9, respeitando a divisão por fases: cadastros com apelidos, lançamentos com splits e parcelamento em grupo, faturas com ciclo de vida completo e ajuste manual, contas a receber com resumo de cobrança, recorrências pendentes, orçamento com alertas, tela inicial combinada, bot com comandos, linguagem natural, edição e avisos agendados, a projeção "vou pagar no próximo mês", fila offline para novos lançamentos e exportação e restauração.
- **Qualidade e entrega**:
  - CI com lint, typecheck, testes unitários, testes de integração do Worker, avaliação do parser e E2E;
  - CD com migrações D1 aditivas, deploy do Worker e do Pages e registro do webhook;
  - rollback por `wrangler rollback` e D1 Time Travel;
  - `README.md` com setup, segredos, deploy e troca de provedor de IA.
- **Observabilidade**: logs estruturados, métricas diárias de qualidade da IA, alerta de falhas ao titular pelo Telegram e tela de saúde do sistema.
- **Conclusão**: o trabalho está concluído quando todos os critérios de aceite de negócio, produto, técnica, segurança e operação forem atendidos e o piloto de 2 ciclos de fatura bater com as faturas reais. Não invente comandos ou recursos de plataforma: confirme cada recurso e limite do Cloudflare e dos provedores de IA na documentação oficial antes de usá-lo.
