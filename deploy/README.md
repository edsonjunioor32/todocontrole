# Deploy

## Publicação e ordem de atualização

O workflow **Publicar no GitHub Pages** publica `apps/web/dist` no ambiente
`github-pages` ao receber um push em `main` ou um disparo manual. O site é
`https://edsonjunioor32.github.io/todocontrole/`. A API usa o serviço
`todocontrole-api` do Compose na VPS ARM64, com nginx servindo HTTPS.

Na VPS, `bash deploy/deploy.sh <sha-curto>` constrói `todocontrole-api:<sha>`
a partir do checkout que contém `deploy/` e `apps/api/`. Quando uma mudança
no frontend depende de comportamento novo da API, prepare na VPS, antes
do push em `main`, um checkout ou artefato de código do mesmo commit
validado. O procedimento habitual atualiza `/opt/todocontrole` via Git.
Para um commit ainda fora de `main`, o script aceita seu código-fonte
já transferido, com a configuração local da VPS no checkout. Use o SHA
real do código transferido. A configuração local fica fora do artefato.

Após a atualização da API e antes do push, verifique `GET /health` no
loopback e via HTTPS. Para o uso de `Idempotency-Key`, verifique também
o preflight HTTPS enviado pelo navegador, sem autenticação e sem gravar dados.

```bash
curl -fsS http://127.0.0.1:8095/health
curl -fsS https://todocontrole.161.153.104.121.sslip.io/health
curl -fsS -D - -o /dev/null -X OPTIONS \
  https://todocontrole.161.153.104.121.sslip.io/api/transactions \
  -H 'Origin: https://edsonjunioor32.github.io' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: authorization,content-type,idempotency-key'
```

O preflight deve retornar 2xx, a origem do Pages em
`Access-Control-Allow-Origin`, `POST` em `Access-Control-Allow-Methods` e
os três headers solicitados em `Access-Control-Allow-Headers`.

## Ensaio de migração e rollback

Com um banco existente, o deploy faz o backup local e usa o backup online
do SQLite para criar uma cópia consistente, incluindo o WAL, em um volume
temporário. Somente o processo de cópia monta o volume ativo, em modo de
leitura. As imagens candidata e anterior executam sobre a cópia, cada uma
em um contêiner sem rede externa e com configuração sintética. O ensaio
verifica integridade, inicialização, login, leitura de transações e se a
imagem anterior lê uma conta gravada pela candidata após as migrações.

Se o ensaio falhar, a troca é interrompida antes de executar `compose up`.
Para um volume existente, a referência anterior vem de `.last-good-tag`
ou da imagem do contêiner atual. Sem uma imagem anterior disponível,
identifique a versão implantada antes de tentar a troca.

Se a troca falhar em `compose up` ou no healthcheck, o deploy tenta subir
a imagem anterior com o banco ativo e sai com erro. A troca de imagem
preserva gravações feitas desde o backup. O ensaio cobre o caminho
exercitado acima. Ao planejar uma migração que altera dados de negócio,
valide as operações afetadas em cópia descartável. Antes de considerar
uma restauração em caso de desastre, preserve o estado atual e planeje a
reconciliação das gravações posteriores ao backup.

## Verificações locais

```bash
bash deploy/tests/operations.sh
node --test deploy/tests/rollback-probe.test.cjs
```

Os testes usam comandos simulados e SQLite sintético em diretórios
temporários. Não precisam de conexão com a VPS ou com o armazenamento externo.

## Auditoria de rateios

Execute em modo somente leitura, de preferência sobre uma cópia do backup:

```bash
sqlite3 -readonly -header -column /caminho/backup.db < deploy/audit-splits.sql
```

A consulta lista receitas, despesas e estornos ativos com soma de rateios divergente,
incluindo lançamentos sem rateio. Transferências e pagamentos de fatura ficam
fora da verificação. Nenhuma linha no resultado indica que os rateios conferem.

## backup.sh (cron)

O cron de backup executa a cópia instalada em `/opt/todocontrole/deploy/backup.sh`,
não o arquivo do repositório. A cada mudança em `deploy/backup.sh`, reinstale:

```bash
sudo install -D -m 755 deploy/backup.sh /opt/todocontrole/deploy/backup.sh
```

O `deploy/deploy.sh` faz isso automaticamente (passo 0, idempotente: só copia se o
conteúdo diferir) quando `sudo -n` está disponível; caso contrário, apenas avisa
com o comando acima.

## nginx

```bash
sudo install -m 644 deploy/nginx-todocontrole.conf /etc/nginx/sites-available/todocontrole
sudo nginx -t && sudo systemctl reload nginx
```
