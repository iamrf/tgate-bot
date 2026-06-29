import http from "node:http";
import { webhookCallback } from "grammy";
import { config } from "./config.js";
import { recordBotStart } from "./database.js";
import { createLogger } from "./logger.js";

const log = createLogger("server");

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

/**
 * HTTP server for webhook mode and auxiliary API routes.
 */
export function createServer(bot) {
  const handleWebhook = webhookCallback(bot, "http", {
    secretToken: config.webhookSecret || undefined,
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, { status: "ok" });
      return;
    }

    if (req.method === "POST" && url.pathname === config.webhookPath) {
      try {
        await handleWebhook(req, res);
      } catch (error) {
        log.error("Webhook handler error", { error: error.message });
        if (!res.headersSent) {
          sendJson(res, 500, { error: "Internal server error" });
        }
      }
      return;
    }

    /**
     * External bot-start callback.
     * Required bots can POST here when a user sends /start gatekeeper.
     *
     * Body: { "user_id": 123, "bot_username": "helperbot", "secret": "..." }
     */
    if (req.method === "POST" && url.pathname === "/api/bot-start") {
      try {
        const body = JSON.parse(await readBody(req));
        const { user_id: userId, bot_username: botUsername, secret } = body;

        if (!config.botVerifySecret || secret !== config.botVerifySecret) {
          sendJson(res, 403, { error: "Invalid secret" });
          return;
        }

        if (!userId || !botUsername) {
          sendJson(res, 400, { error: "user_id and bot_username are required" });
          return;
        }

        const normalized = String(botUsername).replace(/^@/, "").toLowerCase();
        const isConfigured = config.requiredTargets.some(
          (t) => t.type === "bot" && t.username.toLowerCase() === normalized,
        );

        if (!isConfigured) {
          sendJson(res, 400, { error: "bot_username is not a configured target" });
          return;
        }

        await recordBotStart(Number(userId), normalized);
        log.info("Bot start recorded", { userId, botUsername: normalized });
        sendJson(res, 200, { ok: true });
      } catch (error) {
        log.error("bot-start API error", { error: error.message });
        sendJson(res, 400, { error: "Invalid JSON body" });
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });

  return server;
}

export function startServer(server) {
  return new Promise((resolve) => {
    server.listen(config.port, () => {
      log.info("HTTP server listening", { port: config.port });
      resolve();
    });
  });
}
