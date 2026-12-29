export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export function stderrLogger(scope: string): Logger {
  const write = (level: string, message: string) => process.stderr.write(`${new Date().toISOString()} ${level} [${scope}] ${message}\n`);
  return {
    info: (message) => write("INFO", message),
    warn: (message) => write("WARN", message),
    error: (message) => write("ERROR", message),
  };
}
