/**
 * Vercel serverless entry point.
 *
 * Requires REDIS_URL — SQLite does not persist on Vercel.
 * Set BOT_MODE=webhook and configure WEBHOOK_* env vars in the Vercel dashboard.
 */
import { webhookCallback } from "grammy";
import { initCache } from "../src/cache.js";
import { createBot } from "../src/bot.js";
import { config, validateConfig } from "../src/config.js";
import { initDatabase } from "../src/database.js";
import { setLogLevel } from "../src/logger.js";
import { createServer } from "../src/server.js";

let webhookHandler = null;
let apiHandler = null;

async function ensureInitialized() {
  if (webhookHandler) return;

  validateConfig();
  setLogLevel(config.logLevel);

  if (!config.redisUrl) {
    throw new Error("REDIS_URL is required on Vercel (SQLite is not persistent).");
  }

  initDatabase(config.verifiedDbPath);
  await initCache(config.redisUrl);

  const bot = createBot();
  webhookHandler = webhookCallback(bot, "https", {
    secretToken: config.webhookSecret || undefined,
  });

  // Reuse HTTP router for /health and /api/bot-start
  const server = createServer(bot);
  apiHandler = (req, res) => server.emit("request", req, res);
}

export default async function handler(req, res) {
  try {
    await ensureInitialized();

    const url = new URL(req.url ?? "/", `https://${req.headers.host ?? "localhost"}`);

    if (url.pathname === config.webhookPath) {
      return webhookHandler(req, res);
    }

    return apiHandler(req, res);
  } catch (error) {
    console.error(error);
    res.statusCode = 500;
    res.end(JSON.stringify({ error: error.message }));
  }
}
