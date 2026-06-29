import { createLogger } from "./logger.js";

const log = createLogger("cache");

/**
 * Simple TTL cache used when Redis is not configured.
 */
class MemoryCache {
  constructor() {
    this.store = new Map();
  }

  async get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key, value, ttlSeconds) {
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async del(key) {
    this.store.delete(key);
  }

  async close() {
    this.store.clear();
  }
}

/**
 * Redis-backed cache with graceful fallback to memory.
 */
class RedisCache {
  constructor(redisUrl) {
    this.redisUrl = redisUrl;
    this.client = null;
    this.fallback = new MemoryCache();
    this.usingFallback = false;
  }

  async connect() {
    try {
      const { default: Redis } = await import("ioredis");
      this.client = new Redis(this.redisUrl, {
        maxRetriesPerRequest: 2,
        lazyConnect: true,
      });
      await this.client.connect();
      log.info("Connected to Redis");
    } catch (error) {
      log.warn("Redis unavailable, using in-memory cache", { error: error.message });
      this.usingFallback = true;
      this.client = null;
    }
  }

  async get(key) {
    if (this.usingFallback || !this.client) {
      return this.fallback.get(key);
    }
    try {
      const raw = await this.client.get(key);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      log.warn("Redis GET failed", { key, error: error.message });
      return this.fallback.get(key);
    }
  }

  async set(key, value, ttlSeconds) {
    if (this.usingFallback || !this.client) {
      return this.fallback.set(key, value, ttlSeconds);
    }
    try {
      await this.client.set(key, JSON.stringify(value), "EX", ttlSeconds);
    } catch (error) {
      log.warn("Redis SET failed", { key, error: error.message });
      await this.fallback.set(key, value, ttlSeconds);
    }
  }

  async del(key) {
    if (this.usingFallback || !this.client) {
      return this.fallback.del(key);
    }
    try {
      await this.client.del(key);
    } catch (error) {
      log.warn("Redis DEL failed", { key, error: error.message });
      await this.fallback.del(key);
    }
  }

  async close() {
    if (this.client) {
      await this.client.quit();
    }
    await this.fallback.close();
  }
}

let cacheInstance = null;

export async function initCache(redisUrl) {
  if (redisUrl) {
    cacheInstance = new RedisCache(redisUrl);
    await cacheInstance.connect();
  } else {
    cacheInstance = new MemoryCache();
    log.info("Using in-memory membership cache");
  }
  return cacheInstance;
}

export function getCache() {
  if (!cacheInstance) {
    cacheInstance = new MemoryCache();
  }
  return cacheInstance;
}

export async function closeCache() {
  if (cacheInstance?.close) {
    await cacheInstance.close();
  }
  cacheInstance = null;
}
