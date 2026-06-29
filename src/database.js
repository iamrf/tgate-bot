import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { createLogger } from "./logger.js";

const log = createLogger("database");

let db = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS verified_users (
  user_id INTEGER PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  verified_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_checked_at TEXT
);

CREATE TABLE IF NOT EXISTS bot_start_verifications (
  user_id INTEGER NOT NULL,
  bot_username TEXT NOT NULL,
  verified_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, bot_username)
);

CREATE INDEX IF NOT EXISTS idx_verified_users_verified_at
  ON verified_users(verified_at);
`;

export function initDatabase(dbPath) {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });

  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(SCHEMA);
  log.info("Database initialized", { path: dbPath });
  return db;
}

export function getDatabase() {
  if (!db) {
    throw new Error("Database not initialized. Call initDatabase() first.");
  }
  return db;
}

export function isUserVerified(userId) {
  const row = getDatabase()
    .prepare("SELECT 1 FROM verified_users WHERE user_id = ?")
    .get(userId);
  return Boolean(row);
}

export function markUserVerified(user, metadata = {}) {
  getDatabase()
    .prepare(
      `INSERT INTO verified_users (user_id, username, first_name, last_checked_at)
       VALUES (@user_id, @username, @first_name, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         username = excluded.username,
         first_name = excluded.first_name,
         last_checked_at = datetime('now')`,
    )
    .run({
      user_id: user.id,
      username: user.username ?? null,
      first_name: user.first_name ?? null,
      ...metadata,
    });
}

export function revokeUserVerification(userId) {
  const result = getDatabase()
    .prepare("DELETE FROM verified_users WHERE user_id = ?")
    .run(userId);
  return result.changes > 0;
}

export function recordBotStart(userId, botUsername) {
  getDatabase()
    .prepare(
      `INSERT INTO bot_start_verifications (user_id, bot_username)
       VALUES (?, ?)
       ON CONFLICT(user_id, bot_username) DO UPDATE SET
         verified_at = datetime('now')`,
    )
    .run(userId, botUsername.toLowerCase());
}

export function hasBotStartVerification(userId, botUsername) {
  const row = getDatabase()
    .prepare(
      "SELECT 1 FROM bot_start_verifications WHERE user_id = ? AND bot_username = ?",
    )
    .get(userId, botUsername.toLowerCase());
  return Boolean(row);
}

export function getVerifiedUserCount() {
  const row = getDatabase()
    .prepare("SELECT COUNT(*) AS count FROM verified_users")
    .get();
  return row.count;
}

export function closeDatabase() {
  if (db) {
    db.close();
    db = null;
    log.info("Database connection closed");
  }
}
