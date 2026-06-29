import dotenv from "dotenv";

dotenv.config();

const VALID_MEMBER_STATUSES = new Set([
  "creator",
  "administrator",
  "member",
  "restricted",
]);

/**
 * Parse REQUIRED_TARGETS env var.
 * Format: channel:@foo,bot:@bar or legacy comma list @foo,@bar
 */
function parseRequiredTargets(raw) {
  if (!raw?.trim()) {
    return [];
  }

  return raw.split(",").map((entry) => {
    const trimmed = entry.trim();
    if (!trimmed) return null;

    let type = "channel";
    let username = trimmed;

    if (trimmed.includes(":")) {
      const [prefix, ...rest] = trimmed.split(":");
      const normalized = prefix.toLowerCase();
      if (normalized === "channel" || normalized === "bot") {
        type = normalized;
        username = rest.join(":");
      }
    }

    username = username.replace(/^@/, "").trim();
    if (!username) return null;

    return { type, username, label: `@${username}` };
  }).filter(Boolean);
}

function parseAdminIds(raw) {
  if (!raw?.trim()) return new Set();
  return new Set(
    raw
      .split(",")
      .map((id) => Number(id.trim()))
      .filter((id) => Number.isFinite(id)),
  );
}

export const config = {
  botToken: process.env.BOT_TOKEN ?? "",
  requiredTargets: parseRequiredTargets(process.env.REQUIRED_TARGETS ?? process.env.REQUIRED_CHANNELS ?? ""),
  mainChannelLink: process.env.MAIN_CHANNEL_LINK ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  botMode: (process.env.BOT_MODE ?? "polling").toLowerCase(),
  webhookDomain: process.env.WEBHOOK_DOMAIN ?? "",
  webhookPath: process.env.WEBHOOK_PATH ?? "/telegram/webhook",
  webhookSecret: process.env.WEBHOOK_SECRET ?? "",
  port: Number(process.env.PORT ?? 3000),
  redisUrl: process.env.REDIS_URL ?? "",
  cacheTtlSeconds: Number(process.env.CACHE_TTL_SECONDS ?? 300),
  botVerifySecret: process.env.BOT_VERIFY_SECRET ?? "",
  mainChannelId: process.env.MAIN_CHANNEL_ID
    ? Number(process.env.MAIN_CHANNEL_ID)
    : null,
  adminUserIds: parseAdminIds(process.env.ADMIN_USER_IDS ?? ""),
  logLevel: (process.env.LOG_LEVEL ?? "info").toLowerCase(),
};

export { VALID_MEMBER_STATUSES };

export function validateConfig() {
  const errors = [];

  if (!config.botToken) {
    errors.push("BOT_TOKEN is required");
  }

  if (!config.databaseUrl) {
    errors.push("DATABASE_URL is required (PostgreSQL connection string)");
  }

  if (config.requiredTargets.length === 0) {
    errors.push("REQUIRED_TARGETS (or REQUIRED_CHANNELS) must list at least one target");
  }

  if (!config.mainChannelLink) {
    errors.push("MAIN_CHANNEL_LINK is required");
  }

  if (config.botMode === "webhook") {
    if (!config.webhookDomain) {
      errors.push("WEBHOOK_DOMAIN is required when BOT_MODE=webhook");
    }
    if (!config.webhookSecret) {
      errors.push("WEBHOOK_SECRET is required when BOT_MODE=webhook");
    }
  }

  if (errors.length > 0) {
    throw new Error(`Configuration error:\n  - ${errors.join("\n  - ")}`);
  }
}

export function getWebhookUrl() {
  const domain = config.webhookDomain.replace(/\/$/, "");
  const path = config.webhookPath.startsWith("/")
    ? config.webhookPath
    : `/${config.webhookPath}`;
  return `${domain}${path}`;
}
