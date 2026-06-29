# Deployment Guide

This guide covers deploying **tgate-bot** on:

1. [Ubuntu VPS](#1-ubuntu-vps-recommended) — full features, recommended for production
2. [Docker](#2-docker)
3. [Vercel](#3-vercel-serverless)
4. [Cloudflare Workers / Pages](#4-cloudflare-workers--pages)

---

## Before You Deploy

Regardless of platform:

1. Set `REQUIRED_TARGETS` and `MAIN_CHANNEL_LINK` in your environment.
2. Add the bot as **administrator** in every channel you verify.
3. Choose a runtime mode:
   - **Polling** — simplest for local dev; not ideal for multi-instance production.
   - **Webhook** — recommended for production (single HTTPS endpoint).

---

## 1. Ubuntu VPS (Recommended)

Best option for full SQLite persistence, auto-kick, and long-running processes.

### 1.1 Server requirements

- Ubuntu 22.04 or 24.04 LTS
- Node.js 20 LTS
- Nginx (reverse proxy + TLS)
- Optional: Redis for caching

### 1.2 Install dependencies

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git nginx certbot python3-certbot-nginx

# Node.js 20 via NodeSource
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

node -v   # v20.x
npm -v
```

### 1.3 Deploy the application

```bash
sudo adduser --disabled-password --gecos "" tgate
sudo su - tgate

git clone <your-repo-url> tgate-bot
cd tgate-bot
cp .env.example .env
nano .env
```

Example production `.env`:

```env
BOT_TOKEN=your-token
REQUIRED_TARGETS=channel:@channel1,channel:@channel2
MAIN_CHANNEL_LINK=https://t.me/+YourInviteHash
VERIFIED_DB=/home/tgate/tgate-bot/data/verified.db

BOT_MODE=webhook
WEBHOOK_DOMAIN=https://bot.yourdomain.com
WEBHOOK_PATH=/telegram/webhook
WEBHOOK_SECRET=replace-with-64-char-random-string
PORT=3000

REDIS_URL=redis://127.0.0.1:6379
CACHE_TTL_SECONDS=300
MAIN_CHANNEL_ID=-1001234567890
ADMIN_USER_IDS=123456789
LOG_LEVEL=info
```

```bash
npm install --omit=dev
mkdir -p data
```

### 1.4 Optional: Redis

```bash
sudo apt install -y redis-server
sudo systemctl enable redis-server
sudo systemctl start redis-server
```

### 1.5 Systemd service

Exit back to your sudo user and create `/etc/systemd/system/tgate-bot.service`:

```ini
[Unit]
Description=Telegram Gatekeeper Bot
After=network.target redis-server.service
Wants=network-online.target

[Service]
Type=simple
User=tgate
WorkingDirectory=/home/tgate/tgate-bot
EnvironmentFile=/home/tgate/tgate-bot/.env
ExecStart=/usr/bin/node src/index.js
Restart=on-failure
RestartSec=5

# Hardening
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=/home/tgate/tgate-bot/data

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable tgate-bot
sudo systemctl start tgate-bot
sudo systemctl status tgate-bot
journalctl -u tgate-bot -f
```

### 1.6 Nginx reverse proxy + TLS

Create `/etc/nginx/sites-available/tgate-bot`:

```nginx
server {
    listen 80;
    server_name bot.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/tgate-bot /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx

sudo certbot --nginx -d bot.yourdomain.com
```

### 1.7 Register webhook

The bot registers the webhook on startup when `BOT_MODE=webhook`. Verify:

```bash
curl https://bot.yourdomain.com/health
# {"status":"ok"}
```

Or register manually:

```bash
cd /home/tgate/tgate-bot
npm run webhook:set
```

### 1.8 Updates

```bash
sudo systemctl stop tgate-bot
cd /home/tgate/tgate-bot
git pull
npm install --omit=dev
sudo systemctl start tgate-bot
```

---

## 2. Docker

Works on any host with Docker Compose.

```bash
cp .env.example .env
nano .env
```

Set at minimum:

```env
BOT_MODE=webhook
WEBHOOK_DOMAIN=https://bot.yourdomain.com
WEBHOOK_SECRET=your-secret
```

Build and run:

```bash
docker compose up -d --build
docker compose logs -f bot
```

With Redis:

```env
REDIS_URL=redis://redis:6379
```

```bash
docker compose --profile redis up -d --build
```

Point your reverse proxy (Nginx, Caddy, Traefik) at port `3000`.

---

## 3. Vercel (Serverless)

Vercel runs the bot as a serverless function. **SQLite does not persist** across invocations — you **must** use Redis.

### 3.1 Limitations on Vercel

| Feature | Supported |
|---|---|
| Webhook mode | Yes |
| Polling | No (no long-running process) |
| SQLite verified DB | No — ephemeral filesystem |
| Redis cache | Yes |
| Auto-kick (`chat_member`) | Yes (if webhook receives updates) |
| `/api/bot-start` | Yes |

For verified-user persistence on Vercel, use Redis for cache and accept that the SQLite file resets on cold starts — **for production on Vercel, prefer Ubuntu or Docker**. Alternatively, use [Turso](https://turso.tech/) or self-host instead.

### 3.2 Deploy steps

1. Push the repo to GitHub.
2. Import the project in [Vercel](https://vercel.com/new).
3. Set environment variables in the Vercel dashboard:

```env
BOT_TOKEN=...
REQUIRED_TARGETS=channel:@channel1,channel:@channel2
MAIN_CHANNEL_LINK=https://t.me/+InviteHash
BOT_MODE=webhook
WEBHOOK_DOMAIN=https://your-project.vercel.app
WEBHOOK_PATH=/telegram/webhook
WEBHOOK_SECRET=long-random-string
REDIS_URL=rediss://default:password@your-upstash-url
CACHE_TTL_SECONDS=300
LOG_LEVEL=info
```

4. Deploy. Vercel uses `vercel.json` to route:
   - `POST /telegram/webhook` → bot handler
   - `POST /api/bot-start` → bot-start API
   - `GET /health` → health check

5. Register the webhook:

```bash
WEBHOOK_DOMAIN=https://your-project.vercel.app \
WEBHOOK_SECRET=... \
BOT_TOKEN=... \
node scripts/set-webhook.js set
```

### 3.3 Redis on Vercel

Use [Upstash Redis](https://upstash.com/) (works with `ioredis` via `REDIS_URL`):

1. Create an Upstash database.
2. Copy the `rediss://` connection string into `REDIS_URL`.

### 3.4 Custom domain

In Vercel → Settings → Domains, add `bot.yourdomain.com` and update `WEBHOOK_DOMAIN`, then re-run `set-webhook.js`.

---

## 4. Cloudflare Workers / Pages

Cloudflare Workers can receive Telegram webhooks at the edge. This repo ships a Node.js server; for Cloudflare you need a Workers-compatible adapter.

### 4.1 Recommended approach: Workers + external Redis

Because `better-sqlite3` is a native Node addon, it **does not run on Cloudflare Workers**. Use:

- **Cloudflare Workers** for the webhook handler
- **Upstash Redis** for cache + verified-user storage
- Or proxy to your Ubuntu/Docker backend via Cloudflare Tunnel (simplest)

### 4.2 Option A — Cloudflare Tunnel to Ubuntu/Docker (Easiest)

Run the bot on your VPS (Section 1) and expose it through Cloudflare Tunnel without opening ports:

```bash
# On Ubuntu VPS
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -o cloudflared.deb
sudo dpkg -i cloudflared.deb

cloudflared tunnel login
cloudflared tunnel create tgate-bot
cloudflared tunnel route dns tgate-bot bot.yourdomain.com
```

Create `~/.cloudflared/config.yml`:

```yaml
tunnel: <TUNNEL-UUID>
credentials-file: /home/tgate/.cloudflared/<TUNNEL-UUID>.json

ingress:
  - hostname: bot.yourdomain.com
    service: http://127.0.0.1:3000
  - service: http_status:404
```

```bash
sudo cloudflared service install
sudo systemctl start cloudflared
```

Set `WEBHOOK_DOMAIN=https://bot.yourdomain.com` and start the bot. Cloudflare handles TLS and DDoS protection.

### 4.3 Option B — Cloudflare Pages (Static + Functions)

Cloudflare Pages Functions support a fetch handler but not native SQLite. Steps:

1. Create a Pages project connected to your Git repo.
2. Add a Pages Function at `functions/telegram/webhook.js`:

```javascript
export async function onRequestPost(context) {
  const { env, request } = context;

  const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (secret !== env.WEBHOOK_SECRET) {
    return new Response("Forbidden", { status: 403 });
  }

  const backend = env.BACKEND_URL;
  return fetch(`${backend}/telegram/webhook`, {
    method: "POST",
    headers: request.headers,
    body: request.body,
  });
}
```

3. Set secrets in Pages → Settings → Environment variables:
   - `WEBHOOK_SECRET`
   - `BACKEND_URL` (your VPS URL via Tunnel)

This pattern uses Cloudflare as an edge proxy while the full bot runs on your server.

### 4.4 Option C — Pure Workers (Advanced)

For a fully edge-native deployment:

1. Rewrite storage to use [Cloudflare KV](https://developers.cloudflare.com/kv/) or [D1](https://developers.cloudflare.com/d1/) instead of SQLite.
2. Use grammY's [Cloudflare Workers adapter](https://grammy.dev/guide/deployment-types.html#cloudflare-workers).
3. Replace `better-sqlite3` with D1 SQL or KV key-value store.

This requires code changes beyond the default Node.js deployment. **Option A (Tunnel)** is the practical choice for Cloudflare + this repo.

---

## Environment Checklist (Production)

```text
[ ] BOT_TOKEN set
[ ] REQUIRED_TARGETS configured
[ ] MAIN_CHANNEL_LINK set
[ ] Bot is admin in all channel targets
[ ] BOT_MODE=webhook
[ ] WEBHOOK_DOMAIN matches public HTTPS URL
[ ] WEBHOOK_SECRET is strong (32+ chars)
[ ] HTTPS/TLS terminates correctly
[ ] GET /health returns 200
[ ] Webhook registered (bot starts without polling errors)
[ ] /start flow tested end-to-end
[ ] MAIN_CHANNEL_ID set if using auto-kick
[ ] REDIS_URL set (required on Vercel; recommended elsewhere)
[ ] ADMIN_USER_IDS set
[ ] .env not committed to git
```

---

## Webhook Verification

Test from your machine:

```bash
# Health
curl -s https://bot.yourdomain.com/health

# Webhook info (replace TOKEN)
curl -s "https://api.telegram.org/bot<TOKEN>/getWebhookInfo" | jq
```

Expected `getWebhookInfo` response:

```json
{
  "ok": true,
  "result": {
    "url": "https://bot.yourdomain.com/telegram/webhook",
    "has_custom_certificate": false,
    "pending_update_count": 0
  }
}
```

---

## Monitoring

### Logs

| Platform | Command |
|---|---|
| Ubuntu systemd | `journalctl -u tgate-bot -f` |
| Docker | `docker compose logs -f bot` |
| Vercel | Dashboard → Deployments → Functions → Logs |

### Uptime

Monitor `GET /health` with UptimeRobot, Better Stack, or Cloudflare Health Checks.

---

## Rollback

### Ubuntu

```bash
sudo systemctl stop tgate-bot
cd /home/tgate/tgate-bot
git checkout <previous-tag-or-commit>
npm install --omit=dev
sudo systemctl start tgate-bot
```

### Docker

```bash
docker compose down
git checkout <previous-tag>
docker compose up -d --build
```

### Vercel

Redeploy a previous deployment from the Vercel dashboard → Deployments → ⋯ → Promote to Production.

---

## Support Matrix

| Platform | Polling | Webhook | SQLite | Redis cache | Auto-kick | Recommended |
|---|---|---|---|---|---|---|
| Ubuntu VPS | Yes | Yes | Yes | Yes | Yes | **Best** |
| Docker | Yes | Yes | Yes | Yes | Yes | **Best** |
| Vercel | No | Yes | No* | Yes | Yes | Dev / light use |
| CF Tunnel + VPS | Yes | Yes | Yes | Yes | Yes | **Best with CF CDN** |
| CF Workers (pure) | No | Yes** | No | KV/D1** | Partial** | Requires fork |

\* Ephemeral on serverless; use Redis or self-host for durable verified list.  
\*\* Requires adapter rewrite (Option C above).
