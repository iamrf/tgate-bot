# tgate-bot

A production-ready **Telegram force-join gatekeeper bot**. Users must subscribe to all configured channels (and optionally start required bots) before receiving access to your main channel.

Built with [grammY](https://grammy.dev/), Node.js 18+, and PostgreSQL.

## Features

- Multi-target membership verification via [`getChatMember`](https://core.telegram.org/bots/api#getchatmember)
- Inline **Join** / **Start** buttons for missing targets
- **Verify** button to re-check after joining
- PostgreSQL store for verified users (Neon, Supabase, Railway, local Docker, etc.)
- Optional Redis cache (5–10 min TTL) to reduce API calls
- Auto-kick from main channel when a user leaves a required channel
- Webhook and polling modes
- Docker support
- External API for bot-start verification callbacks

## Prerequisites

Before running the bot:

1. Create a bot via [@BotFather](https://t.me/BotFather) and copy the token.
2. **Add your bot as an administrator** in every channel/group you want to verify. Without admin rights, `getChatMember` will fail.
3. For auto-kick and leave detection, the bot also needs admin rights in the main channel and must receive `chat_member` updates (enabled automatically when the bot is admin).
4. Prepare an invite link for your main channel (`MAIN_CHANNEL_LINK`).
5. Provision a PostgreSQL database and set `DATABASE_URL` ([Neon](https://neon.tech), [Supabase](https://supabase.com), local Docker, etc.).

## Quick Start

```bash
git clone <your-repo-url> tgate-bot
cd tgate-bot
cp .env.example .env
# Edit .env with your values
npm install
npm start
```

Send `/start` to your bot in Telegram to test the flow.

## Configuration

Copy `.env.example` to `.env` and set the variables below.

| Variable | Required | Description |
|---|---|---|
| `BOT_TOKEN` | Yes | Telegram bot token from BotFather |
| `REQUIRED_TARGETS` | Yes | Comma-separated list of targets (see below) |
| `MAIN_CHANNEL_LINK` | Yes | Invite link shown after successful verification |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `DATABASE_SSL` | No | SSL override (`true` / `false`; auto-detected for Neon/Supabase) |
| `DATABASE_POOL_SIZE` | No | Connection pool size (default: `10`) |
| `BOT_MODE` | No | `polling` (default) or `webhook` |
| `WEBHOOK_DOMAIN` | Webhook | Public HTTPS URL, e.g. `https://bot.example.com` |
| `WEBHOOK_PATH` | No | Webhook path (default: `/telegram/webhook`) |
| `WEBHOOK_SECRET` | Webhook | Random secret sent in `X-Telegram-Bot-Api-Secret-Token` |
| `PORT` | No | HTTP port for webhook server (default: `3000`) |
| `REDIS_URL` | No | Redis URL for membership cache |
| `CACHE_TTL_SECONDS` | No | Cache TTL in seconds (default: `300`) |
| `MAIN_CHANNEL_ID` | No | Numeric chat ID for auto-kick (e.g. `-1001234567890`) |
| `BOT_VERIFY_SECRET` | No | Secret for `/api/bot-start` callbacks |
| `ADMIN_USER_IDS` | No | Comma-separated Telegram user IDs for `/stats` |
| `LOG_LEVEL` | No | `debug`, `info`, `warn`, `error` |

### Target format

`REQUIRED_TARGETS` accepts prefixed entries:

```env
REQUIRED_TARGETS=channel:@news,channel:@community,bot:@helperbot
```

| Prefix | Verification method |
|---|---|
| `channel:` | Automatic via `getChatMember` (bot must be admin in the channel) |
| `bot:` | User must tap **Start**; verified via callback API (see below) |

Legacy format without prefixes treats all entries as channels:

```env
REQUIRED_CHANNELS=@channel1,@channel2
```

## Bot Commands

| Command | Description |
|---|---|
| `/start` | Begin verification flow |
| `/verify` | Force re-check membership |
| `/status` | Show whether you are verified |
| `/help` | List commands |
| `/stats` | Admin: show verified user count |

## Verification Flow

```mermaid
flowchart TD
    A[User sends /start] --> B{Already verified?}
    B -->|Yes| C[Show success + main channel link]
    B -->|No| D[Check all REQUIRED_TARGETS]
    D --> E{All joined?}
    E -->|Yes| F[Mark verified in PostgreSQL]
    F --> C
    E -->|No| G[Show missing targets + Join buttons]
    G --> H[User taps Verify]
    H --> D
```

## Bot-Start Callback API

Telegram does not expose an API to check whether a user started another bot. For `bot:` targets, integrate your required bot to POST:

```http
POST https://your-domain.com/api/bot-start
Content-Type: application/json

{
  "user_id": 123456789,
  "bot_username": "helperbot",
  "secret": "your-BOT_VERIFY_SECRET"
}
```

In your required bot's `/start gatekeeper` handler:

```javascript
await fetch("https://your-domain.com/api/bot-start", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    user_id: ctx.from.id,
    bot_username: "helperbot",
    secret: process.env.BOT_VERIFY_SECRET,
  }),
});
```

## Auto-Kick

When `MAIN_CHANNEL_ID` is set and the bot is admin in that channel:

1. The bot listens for `chat_member` updates in required channels.
2. If a verified user leaves a required channel, their verification is revoked.
3. The bot removes them from the main channel and sends a notification.

## Project Structure

```
tgate-bot/
├── src/
│   ├── index.js          # Entry point (polling / webhook)
│   ├── bot.js            # Command handlers & auto-kick
│   ├── verification.js   # getChatMember checks & cache
│   ├── database.js       # PostgreSQL verified-user store
│   ├── cache.js          # Redis / in-memory cache
│   ├── config.js         # Environment configuration
│   ├── server.js         # HTTP server (webhook + API)
│   └── logger.js         # Structured logging
├── api/
│   └── webhook.js        # Vercel serverless adapter
├── scripts/
│   └── set-webhook.js    # Register / delete webhook
├── Dockerfile
├── docker-compose.yml
├── .env.example
├── README.md
└── DEPLOY.md
```

## Database Schema

PostgreSQL (`DATABASE_URL`). Tables are created automatically on startup.

```sql
-- Verified users (skip re-check on /start)
CREATE TABLE verified_users (
  user_id BIGINT PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_checked_at TIMESTAMPTZ
);

-- Bot-start records for bot: targets
CREATE TABLE bot_start_verifications (
  user_id BIGINT NOT NULL,
  bot_username TEXT NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, bot_username)
);
```

### Provider examples

```env
# Neon
DATABASE_URL=postgresql://user:pass@ep-xxx.us-east-2.aws.neon.tech/neondb?sslmode=require

# Supabase
DATABASE_URL=postgresql://postgres:pass@db.xxx.supabase.co:5432/postgres

# Local Docker (see docker-compose --profile postgres)
DATABASE_URL=postgresql://tgate:tgate@localhost:5432/tgate
DATABASE_SSL=false
```

## Docker

```bash
cp .env.example .env
# Set DATABASE_URL — use bundled Postgres or an external provider
# For bundled Postgres:
#   DATABASE_URL=postgresql://tgate:tgate@postgres:5432/tgate

docker compose --profile postgres up -d --build
```

With Redis cache:

```bash
# Add REDIS_URL=redis://redis:6379 to .env
docker compose --profile postgres --profile redis up -d --build
```

## Webhook Setup (Manual)

```bash
# In .env:
# BOT_MODE=webhook
# WEBHOOK_DOMAIN=https://bot.example.com
# WEBHOOK_SECRET=<random-string>

npm run webhook:set     # register
node scripts/set-webhook.js delete  # remove
```

Health check: `GET /health` → `{"status":"ok"}`

## Troubleshooting

| Problem | Solution |
|---|---|
| `Bot is not an administrator in @channel` | Add the bot as admin in that channel/group |
| `chat not found` | Check the username; use public @username, not invite link |
| `getChatMember` always returns `left` | Bot lacks admin rights or user hasn't joined |
| Auto-kick not working | Set `MAIN_CHANNEL_ID`; bot must be admin with ban permission |
| Bot targets never verify | Implement `/api/bot-start` callback in the required bot |
| Rate limits | Enable `REDIS_URL` and increase `CACHE_TTL_SECONDS` |

## Security Notes

- Never commit `.env` or bot tokens.
- Use a strong `WEBHOOK_SECRET` in production.
- Restrict `/stats` by setting `ADMIN_USER_IDS`.
- Rotate `BOT_VERIFY_SECRET` if leaked.

## License

MIT
