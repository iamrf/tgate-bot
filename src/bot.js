import { Bot, InlineKeyboard } from "grammy";
import { config } from "./config.js";
import {
  getVerifiedUserCount,
  isUserVerified,
  markUserVerified,
  revokeUserVerification,
} from "./database.js";
import { createLogger } from "./logger.js";
import {
  buildTargetLink,
  invalidateUserCache,
  verifyAllTargets,
} from "./verification.js";

const log = createLogger("bot");

const VERIFY_CALLBACK = "verify_membership";

function isAdmin(userId) {
  return config.adminUserIds.has(userId);
}

function buildMissingMessage(verification) {
  const lines = [
    "🔒 <b>Access requires joining all channels below</b>",
    "",
    "You still need to join:",
  ];

  for (const item of verification.missing) {
    const prefix = item.target.type === "bot" ? "🤖" : "📢";
    lines.push(`${prefix} ${item.target.label}`);
  }

  if (verification.errors.length > 0) {
    lines.push("", "⚠️ <i>Some targets could not be checked:</i>");
    for (const item of verification.errors) {
      lines.push(`• ${item.target.label}: ${item.error.message}`);
    }
  }

  lines.push("", "Join the items above, then tap <b>Verify</b>.");
  return lines.join("\n");
}

function buildSuccessMessage() {
  return [
    "✅ <b>Verification successful!</b>",
    "",
    "You have joined all required channels.",
    "",
    `👉 <a href="${config.mainChannelLink}">Open main channel</a>`,
  ].join("\n");
}

function buildKeyboard(verification) {
  const keyboard = new InlineKeyboard();

  for (const item of verification.missing) {
    const url = buildTargetLink(item.target);
    const label =
      item.target.type === "bot"
        ? `Start ${item.target.label}`
        : `Join ${item.target.label}`;
    keyboard.url(label, url).row();
  }

  keyboard.text("✅ Verify", VERIFY_CALLBACK);
  return keyboard;
}

async function runVerification(ctx, { forceRecheck = false } = {}) {
  const user = ctx.from;
  if (!user) return;

  if (!forceRecheck && (await isUserVerified(user.id))) {
    await ctx.reply(buildSuccessMessage(), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
    return;
  }

  await invalidateUserCache(user.id, config.requiredTargets);

  const verification = await verifyAllTargets(
    ctx.api,
    user.id,
    config.requiredTargets,
    config.cacheTtlSeconds,
  );

  if (verification.allJoined) {
    await markUserVerified(user);
    log.info("User verified", { userId: user.id, username: user.username });

    await ctx.reply(buildSuccessMessage(), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
    return;
  }

  await ctx.reply(buildMissingMessage(verification), {
    parse_mode: "HTML",
    reply_markup: buildKeyboard(verification),
    link_preview_options: { is_disabled: true },
  });
}

async function revokeMainChannelAccess(api, userId) {
  if (!config.mainChannelId) return;

  try {
    await api.banChatMember(config.mainChannelId, userId);
    await api.unbanChatMember(config.mainChannelId, userId, {
      only_if_banned: true,
    });
    log.info("Revoked main channel access", { userId, channelId: config.mainChannelId });
  } catch (error) {
    log.error("Failed to revoke main channel access", {
      userId,
      error: error.description ?? error.message,
    });
  }
}

export function createBot() {
  const bot = new Bot(config.botToken);

  bot.catch((error) => {
    const ctx = error.ctx;
    log.error("Unhandled bot error", {
      updateId: ctx?.update?.update_id,
      error: error.error?.description ?? error.message,
    });
  });

  bot.command("start", async (ctx) => {
    await ctx.reply(
      "👋 Welcome! I'll verify your subscriptions before granting access.",
    );
    await runVerification(ctx);
  });

  bot.command("verify", async (ctx) => {
    await runVerification(ctx, { forceRecheck: true });
  });

  bot.command("status", async (ctx) => {
    const user = ctx.from;
    if (!user) return;

    const verified = await isUserVerified(user.id);
    await ctx.reply(
      verified
        ? "✅ You are verified. Use /verify to re-check anytime."
        : "❌ You are not verified yet. Use /start to begin.",
    );
  });

  bot.command("stats", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply("⛔ Admin only.");
      return;
    }

    const count = await getVerifiedUserCount();
    await ctx.reply(`📊 Verified users: <b>${count}</b>`, { parse_mode: "HTML" });
  });

  bot.callbackQuery(VERIFY_CALLBACK, async (ctx) => {
    await ctx.answerCallbackQuery({ text: "Checking membership…" });
    await runVerification(ctx, { forceRecheck: true });
  });

  /**
   * Auto-kick: when a user leaves a required channel, revoke verification
   * and remove them from the main channel (if configured).
   */
  bot.on("chat_member", async (ctx) => {
    const update = ctx.chatMember;
    if (!update) return;

    const targetUser = update.new_chat_member.user;
    if (targetUser.is_bot) return;

    const chatUsername = ctx.chat?.username?.toLowerCase();
    if (!chatUsername) return;

    const isRequired = config.requiredTargets.some(
      (t) => t.type === "channel" && t.username.toLowerCase() === chatUsername,
    );
    if (!isRequired) return;

    const leftStatuses = new Set(["left", "kicked"]);
    const wasMember = !leftStatuses.has(update.old_chat_member.status);
    const isNowLeft = leftStatuses.has(update.new_chat_member.status);

    if (wasMember && isNowLeft) {
      log.info("User left required channel", {
        userId: targetUser.id,
        channel: chatUsername,
      });

      await invalidateUserCache(targetUser.id, config.requiredTargets);

      if (await isUserVerified(targetUser.id)) {
        await revokeUserVerification(targetUser.id);
        await revokeMainChannelAccess(ctx.api, targetUser.id);

        try {
          await ctx.api.sendMessage(
            targetUser.id,
            "⚠️ You left a required channel. Access has been revoked.\n\nUse /start to verify again after rejoining.",
          );
        } catch {
          // User may have blocked the bot
        }
      }
    }
  });

  /**
   * Gate other commands behind verification (optional strict mode).
   */
  bot.on("message", async (ctx, next) => {
    const text = ctx.message?.text ?? "";
    if (text.startsWith("/")) {
      const command = text.split(/\s+/)[0].split("@")[0].toLowerCase();
      const publicCommands = new Set(["/start", "/verify", "/status", "/help", "/stats"]);
      if (!publicCommands.has(command)) {
        if (!(await isUserVerified(ctx.from?.id))) {
          await ctx.reply("Please complete verification first. Send /start.");
          return;
        }
      }
    }
    await next();
  });

  bot.command("help", async (ctx) => {
    await ctx.reply(
      [
        "<b>Commands</b>",
        "/start — Begin verification",
        "/verify — Re-check membership",
        "/status — Show your verification status",
        "/help — Show this message",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  return bot;
}

export { VERIFY_CALLBACK };
