#!/usr/bin/env node
/**
 * Register or remove the Telegram webhook.
 *
 * Usage:
 *   node scripts/set-webhook.js set
 *   node scripts/set-webhook.js delete
 */
import dotenv from "dotenv";
import { Bot } from "grammy";
import { config, getWebhookUrl, validateConfig } from "../src/config.js";

dotenv.config();

const action = process.argv[2] ?? "set";

validateConfig();

const bot = new Bot(config.botToken);

if (action === "delete") {
  await bot.api.deleteWebhook({ drop_pending_updates: true });
  console.log("Webhook deleted.");
} else if (action === "set") {
  if (config.botMode !== "webhook") {
    console.warn("BOT_MODE is not webhook; setting webhook anyway.");
  }
  const url = getWebhookUrl();
  await bot.api.setWebhook(url, {
    secret_token: config.webhookSecret,
    allowed_updates: [
      "message",
      "callback_query",
      "chat_member",
      "my_chat_member",
    ],
  });
  console.log(`Webhook set to ${url}`);
} else {
  console.error("Unknown action. Use: set | delete");
  process.exit(1);
}
