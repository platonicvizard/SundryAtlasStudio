export interface Logger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  debug(message: string, meta?: Record<string, unknown>): void;
}

function formatMeta(meta?: Record<string, unknown>): string {
  if (!meta || Object.keys(meta).length === 0) {
    return "";
  }

  return ` ${JSON.stringify(meta)}`;
}

function emit(level: string, message: string, meta?: Record<string, unknown>): void {
  const line = `[${level}] ${message}${formatMeta(meta)}`;
  if (level === "ERROR") {
    console.error(line);
    return;
  }

  console.log(line);
}

export function createLogger(debugEnabled = false): Logger {
  return {
    info(message, meta) {
      emit("INFO", message, meta);
    },
    warn(message, meta) {
      emit("WARN", message, meta);
    },
    error(message, meta) {
      emit("ERROR", message, meta);
    },
    debug(message, meta) {
      if (debugEnabled) {
        emit("DEBUG", message, meta);
      }
    }
  };
}
