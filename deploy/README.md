# Deploy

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
