import { VALID_MEMBER_STATUSES } from "./config.js";
import { getCache } from "./cache.js";
import { hasBotStartVerification } from "./database.js";
import { createLogger } from "./logger.js";

const log = createLogger("verification");

/**
 * Classify Telegram API errors from getChatMember.
 */
function classifyChatMemberError(error, target) {
  const description = error.description ?? error.message ?? String(error);

  if (description.includes("chat not found")) {
    return {
      code: "CHAT_NOT_FOUND",
      message: `Target ${target.label} was not found. Check the username.`,
      adminRequired: false,
    };
  }

  if (
    description.includes("bot is not a member") ||
    description.includes("not enough rights") ||
    description.includes("need administrator")
  ) {
    return {
      code: "BOT_NOT_ADMIN",
      message: `Bot is not an administrator in ${target.label}. Add the bot as admin to verify membership.`,
      adminRequired: true,
    };
  }

  if (description.includes("user not found")) {
    return {
      code: "USER_NOT_FOUND",
      message: "Could not resolve user for membership check.",
      adminRequired: false,
    };
  }

  return {
    code: "UNKNOWN",
    message: description,
    adminRequired: false,
  };
}

async function checkChannelMembership(api, userId, target) {
  try {
    const member = await api.getChatMember(`@${target.username}`, userId);
    const joined = VALID_MEMBER_STATUSES.has(member.status);

    return {
      target,
      joined,
      status: member.status,
      error: null,
    };
  } catch (error) {
    const classified = classifyChatMemberError(error, target);
    log.warn("getChatMember failed", {
      target: target.label,
      userId,
      code: classified.code,
    });

    return {
      target,
      joined: false,
      status: "error",
      error: classified,
    };
  }
}

async function checkBotTarget(userId, target) {
  const started = await hasBotStartVerification(userId, target.username);

  return {
    target,
    joined: started,
    status: started ? "started" : "not_started",
    error: started
      ? null
      : {
          code: "BOT_NOT_STARTED",
          message: `Please tap Start on ${target.label} and return here to verify.`,
          adminRequired: false,
        },
  };
}

/**
 * Verify a single target, using cache when available.
 */
export async function verifyTarget(api, userId, target, cacheTtlSeconds) {
  const cacheKey = `member:${userId}:${target.type}:${target.username}`;
  const cache = getCache();
  const cached = await cache.get(cacheKey);

  if (cached) {
    log.debug("Cache hit", { cacheKey });
    return cached;
  }

  const result =
    target.type === "bot"
      ? await checkBotTarget(userId, target)
      : await checkChannelMembership(api, userId, target);

  await cache.set(cacheKey, result, cacheTtlSeconds);
  return result;
}

/**
 * Verify all required targets for a user.
 */
export async function verifyAllTargets(api, userId, targets, cacheTtlSeconds) {
  const results = await Promise.all(
    targets.map((target) => verifyTarget(api, userId, target, cacheTtlSeconds)),
  );

  const missing = results.filter((r) => !r.joined);
  const errors = results.filter((r) => r.error?.adminRequired || r.error?.code === "CHAT_NOT_FOUND");
  const allJoined = missing.length === 0;

  return {
    allJoined,
    results,
    missing,
    errors,
  };
}

/**
 * Invalidate cached membership for a user (e.g. after chat_member update).
 */
export async function invalidateUserCache(userId, targets) {
  const cache = getCache();
  await Promise.all(
    targets.map((target) =>
      cache.del(`member:${userId}:${target.type}:${target.username}`),
    ),
  );
}

export function buildTargetLink(target) {
  if (target.type === "bot") {
    return `https://t.me/${target.username}?start=gatekeeper`;
  }
  return `https://t.me/${target.username}`;
}
