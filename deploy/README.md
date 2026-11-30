# Deploy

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
