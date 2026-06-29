const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };

let globalLevel = "info";

export function setLogLevel(level) {
  if (level in LEVELS) {
    globalLevel = level;
  }
}

function shouldLog(level) {
  return LEVELS[level] >= LEVELS[globalLevel];
}

function formatMeta(meta) {
  if (!meta || Object.keys(meta).length === 0) return "";
  return ` ${JSON.stringify(meta)}`;
}

export function createLogger(namespace) {
  const prefix = `[${namespace}]`;

  return {
    debug(message, meta) {
      if (shouldLog("debug")) {
        console.debug(`${new Date().toISOString()} ${prefix} DEBUG ${message}${formatMeta(meta)}`);
      }
    },
    info(message, meta) {
      if (shouldLog("info")) {
        console.info(`${new Date().toISOString()} ${prefix} INFO  ${message}${formatMeta(meta)}`);
      }
    },
    warn(message, meta) {
      if (shouldLog("warn")) {
        console.warn(`${new Date().toISOString()} ${prefix} WARN  ${message}${formatMeta(meta)}`);
      }
    },
    error(message, meta) {
      if (shouldLog("error")) {
        console.error(`${new Date().toISOString()} ${prefix} ERROR ${message}${formatMeta(meta)}`);
      }
    },
  };
}
