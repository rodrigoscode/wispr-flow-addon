import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export interface ProcessRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly stdin: string;
  readonly cwd?: string;
  readonly signal: AbortSignal;
  readonly env?: NodeJS.ProcessEnv;
}

export class ProcessFailedError extends Error {
  readonly exitCode: number | null;
  constructor(command: string, exitCode: number | null, stderrTail: string) {
    super(`${command} saiu com código ${exitCode ?? "?"}${stderrTail === "" ? "" : `: ${stderrTail}`}`);
    this.exitCode = exitCode;
  }
}

const stderrLimit = 2_000;

export async function* streamProcessLines(request: ProcessRequest): AsyncGenerator<string> {
  const child = spawn(request.command, request.args, {
    cwd: request.cwd,
    env: request.env ?? process.env,
    stdio: ["pipe", "pipe", "pipe"],
    signal: request.signal,
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-stderrLimit);
  });
  const exited = new Promise<{ readonly code: number | null; readonly error?: Error }>((resolve) => {
    child.once("error", (error) => resolve({ code: null, error }));
    child.once("close", (code) => resolve({ code }));
  });
  child.stdin.on("error", () => undefined);
  child.stdin.end(request.stdin);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    for await (const line of lines) yield line;
  } catch (error) {
    if (!request.signal.aborted) throw error;
  }
  const { code, error } = await exited;
  if (request.signal.aborted) return;
  if (error !== undefined) throw error;
  if (code !== 0) throw new ProcessFailedError(request.command, code, stderr.trim());
}

export async function runProcess(command: string, args: readonly string[], timeoutMs: number): Promise<{ readonly code: number | null; readonly output: string }> {
  const signal = AbortSignal.timeout(timeoutMs);
  const output: string[] = [];
  try {
    for await (const line of streamProcessLines({ command, args, stdin: "", signal })) output.push(line);
    return { code: 0, output: output.join("\n") };
  } catch (error) {
    if (error instanceof ProcessFailedError) return { code: error.exitCode, output: [...output, error.message].join("\n") };
    return { code: null, output: error instanceof Error ? error.message : String(error) };
  }
}
