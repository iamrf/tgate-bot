import { closeCache, initCache } from "./cache.js";
import { createBot } from "./bot.js";
import { config, getWebhookUrl, validateConfig } from "./config.js";
import { closeDatabase, initDatabase } from "./database.js";
import { setLogLevel, createLogger } from "./logger.js";
import { createServer, startServer } from "./server.js";

const log = createLogger("main");

async function shutdown(bot, server) {
  log.info("Shutting down…");
  bot.stop();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await closeDatabase();
  await closeCache();
  process.exit(0);
}

async function main() {
  validateConfig();
  setLogLevel(config.logLevel);

  await initDatabase(config.databaseUrl);
  await initCache(config.redisUrl);

  const bot = createBot();
  let server = null;

  if (config.botMode === "webhook") {
    server = createServer(bot);
    await startServer(server);

    const webhookUrl = getWebhookUrl();
    await bot.api.setWebhook(webhookUrl, {
      secret_token: config.webhookSecret,
      allowed_updates: [
        "message",
        "callback_query",
        "chat_member",
        "my_chat_member",
      ],
    });
    log.info("Webhook registered", { url: webhookUrl });
  } else {
    log.info("Starting bot in polling mode");
    bot.start({
      allowed_updates: [
        "message",
        "callback_query",
        "chat_member",
        "my_chat_member",
      ],
    });
  }

  const me = await bot.api.getMe();
  log.info("Bot is running", { username: me.username, mode: config.botMode });

  process.once("SIGINT", () => shutdown(bot, server));
  process.once("SIGTERM", () => shutdown(bot, server));
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
