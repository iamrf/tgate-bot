import pg from "pg";
import { createLogger } from "./logger.js";

const log = createLogger("database");

const { Pool } = pg;

let pool = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS verified_users (
  user_id BIGINT PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_checked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS bot_start_verifications (
  user_id BIGINT NOT NULL,
  bot_username TEXT NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, bot_username)
);

CREATE INDEX IF NOT EXISTS idx_verified_users_verified_at
  ON verified_users(verified_at);
`;

/**
 * Resolve SSL options for cloud PostgreSQL providers (Neon, Supabase, etc.).
 */
function resolveSsl(databaseUrl) {
  const explicit = process.env.DATABASE_SSL?.toLowerCase();
  if (explicit === "false" || explicit === "0") return false;
  if (explicit === "true" || explicit === "1") {
    return { rejectUnauthorized: false };
  }

  try {
    const normalized = databaseUrl.replace(/^postgres(ql)?:\/\//, "https://");
    const url = new URL(normalized);
    const sslmode = url.searchParams.get("sslmode");

    if (sslmode === "require" || sslmode === "verify-full" || sslmode === "verify-ca") {
      return { rejectUnauthorized: sslmode !== "require" };
    }

    const host = url.hostname.toLowerCase();
    const cloudHosts = ["neon.tech", "supabase.co", "render.com", "railway.app", "elephantsql.com"];
    if (cloudHosts.some((suffix) => host.endsWith(suffix) || host.includes(suffix))) {
      return { rejectUnauthorized: false };
    }
  } catch {
    // Fall through to pg default
  }

  return undefined;
}

export async function initDatabase(databaseUrl) {
  if (pool) return pool;

  pool = new Pool({
    connectionString: databaseUrl,
    ssl: resolveSsl(databaseUrl),
    max: Number(process.env.DATABASE_POOL_SIZE ?? 10),
  });

  pool.on("error", (error) => {
    log.error("Unexpected pool error", { error: error.message });
  });

  await pool.query(SCHEMA);

  const { rows } = await pool.query("SELECT NOW() AS now");
  log.info("PostgreSQL connected", { serverTime: rows[0].now });
  return pool;
}

export function getPool() {
  if (!pool) {
    throw new Error("Database not initialized. Call initDatabase() first.");
  }
  return pool;
}

export async function isUserVerified(userId) {
  const { rows } = await getPool().query(
    "SELECT 1 FROM verified_users WHERE user_id = $1",
    [userId],
  );
  return rows.length > 0;
}

export async function markUserVerified(user) {
  await getPool().query(
    `INSERT INTO verified_users (user_id, username, first_name, last_checked_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       username = EXCLUDED.username,
       first_name = EXCLUDED.first_name,
       last_checked_at = NOW()`,
    [user.id, user.username ?? null, user.first_name ?? null],
  );
}

export async function revokeUserVerification(userId) {
  const { rowCount } = await getPool().query(
    "DELETE FROM verified_users WHERE user_id = $1",
    [userId],
  );
  return rowCount > 0;
}

export async function recordBotStart(userId, botUsername) {
  await getPool().query(
    `INSERT INTO bot_start_verifications (user_id, bot_username)
     VALUES ($1, $2)
     ON CONFLICT (user_id, bot_username) DO UPDATE SET
       verified_at = NOW()`,
    [userId, botUsername.toLowerCase()],
  );
}

export async function hasBotStartVerification(userId, botUsername) {
  const { rows } = await getPool().query(
    "SELECT 1 FROM bot_start_verifications WHERE user_id = $1 AND bot_username = $2",
    [userId, botUsername.toLowerCase()],
  );
  return rows.length > 0;
}

export async function getVerifiedUserCount() {
  const { rows } = await getPool().query(
    "SELECT COUNT(*)::int AS count FROM verified_users",
  );
  return rows[0].count;
}

export async function closeDatabase() {
  if (pool) {
    await pool.end();
    pool = null;
    log.info("Database connection closed");
  }
}
