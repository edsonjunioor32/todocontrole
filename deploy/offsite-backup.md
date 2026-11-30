# Backup externo (offsite) e monitoramento

O `backup.sh` grava cópias em `/var/backups/todocontrole` na própria VPS. Se a VPS morrer, elas morrem junto. Este guia adiciona uma cópia cifrada fora da VPS e um alerta quando o backup não roda. Nenhuma credencial fica no repositório.

## 1. rclone com crypt

```bash
sudo apt-get install -y rclone
sudo rclone config          # como root, pois o cron do backup roda como root
```

1. Crie o remoto de armazenamento (escolha um):
   - **Backblaze B2**: tipo `b2`, use uma *application key* restrita a um único bucket.
   - **Cloudflare R2**: tipo `s3`, provider `Cloudflare`, endpoint `https://<account-id>.r2.cloudflarestorage.com`, token com permissão só no bucket.
   - **Google Drive**: tipo `drive`, escopo `drive.file`.
   Nomeie, por exemplo, `offsite`.
2. Crie um remoto `crypt` por cima dele, chamado `offsite-crypt`, apontando para `offsite:todocontrole-backups`. Gere senha e salt fortes e **guarde os dois num gerenciador de senhas fora da VPS**. Sem eles o backup não pode ser restaurado.
3. Proteja o arquivo de configuração: `sudo chmod 600 /root/.config/rclone/rclone.conf`.

Teste:

```bash
sudo rclone copy /var/backups/todocontrole offsite-crypt: --include 'todocontrole-*.db.gz'
sudo rclone ls offsite-crypt:
```

## 2. Agendamento

Rode depois do backup diário (03:15), em `/etc/cron.d/todocontrole-offsite`:

```
45 3 * * * root rclone copy /var/backups/todocontrole offsite-crypt: --include 'todocontrole-*.db.gz' --max-age 48h >> /var/log/todocontrole-backup.log 2>&1
```

Use `copy`, não `sync`: um apagamento local não se propaga. Para limitar a retenção remota, configure uma regra de ciclo de vida no bucket (B2/R2), por exemplo 90 dias.

## 3. Monitoramento

O `backup.sh` faz `curl -fsS -m 10 "$HEALTHCHECK_PING_URL"` ao final, se a variável estiver definida.

- **healthchecks.io**: crie um check com período de 1 dia e tolerância de 2 h e copie a URL de ping.
- **Uptime Kuma**: crie um monitor do tipo *Push*. A URL de ping é a URL de push.

```bash
echo 'HEALTHCHECK_PING_URL=https://hc-ping.com/<uuid>' | sudo tee /etc/todocontrole-backup.env
sudo chown root:root /etc/todocontrole-backup.env && sudo chmod 600 /etc/todocontrole-backup.env
```

Se o ping não chegar no período, o serviço avisa (e-mail, Telegram etc.). Para monitorar a API, crie também um monitor HTTP em `https://todocontrole.161.153.104.121.sslip.io/health`.

## 4. Restauração (teste a cada trimestre)

```bash
sudo rclone copy offsite-crypt:todocontrole-AAAAMMDD-HHMMSS.db.gz /tmp/restore/
gunzip /tmp/restore/*.db.gz
sqlite3 /tmp/restore/*.db 'PRAGMA integrity_check;'   # deve imprimir ok
docker compose -f deploy/docker-compose.yml stop todocontrole-api
sudo cp /tmp/restore/todocontrole-*.db "$(docker volume inspect -f '{{ .Mountpoint }}' todocontrole-data)/todocontrole.db"
docker compose -f deploy/docker-compose.yml start todocontrole-api
```

Antes de copiar, remova os arquivos `todocontrole.db-wal` e `todocontrole.db-shm` do volume se existirem. Confira também o dono do arquivo restaurado (o mesmo usuário do container).
