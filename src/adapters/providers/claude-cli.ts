import type { CompletionRequest, LlmProvider } from "../../core/ports.ts";
import { asRecord, parseJsonLine, stringAt, type JsonRecord } from "./json-lines.ts";
import { streamProcessLines } from "./process.ts";

export interface ClaudeCliOptions {
  readonly command: string;
  readonly model: string | null;
}

export function claudeCliArgs(request: Pick<CompletionRequest, "system" | "readableDirs">, model: string | null): string[] {
  const args = [
    "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
    "--system-prompt", request.system,
    "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence",
  ];
  if (model !== null && model !== "") args.push("--model", model);
  if (request.readableDirs.length > 0) args.push("--tools", "Read,Glob,Grep", "--allowed-tools", "Read,Glob,Grep", "--add-dir", ...request.readableDirs);
  else args.push("--tools", "");
  return args;
}

export interface ClaudeStreamState {
  streamedText: boolean;
}

export function claudeEventText(event: JsonRecord, state: ClaudeStreamState): string | null {
  const type = stringAt(event, "type");
  if (type === "stream_event") {
    const inner = asRecord(event["event"]);
    const delta = asRecord(inner?.["delta"]);
    if (stringAt(inner, "type") === "content_block_delta" && stringAt(delta, "type") === "text_delta") {
      const text = stringAt(delta, "text");
      if (text !== null) state.streamedText = true;
      return text;
    }
    return null;
  }
  if (type === "result") {
    if (event["is_error"] === true) throw new Error(stringAt(event, "result") ?? "Claude retornou erro");
    return state.streamedText ? null : stringAt(event, "result");
  }
  return null;
}

export class ClaudeCliProvider implements LlmProvider {
  readonly id = "claude-cli" as const;
  readonly #options: ClaudeCliOptions;

  constructor(options: ClaudeCliOptions) {
    this.#options = options;
  }

  async *complete(request: CompletionRequest): AsyncIterable<string> {
    const state: ClaudeStreamState = { streamedText: false };
    const lines = streamProcessLines({
      command: this.#options.command,
      args: claudeCliArgs(request, this.#options.model),
      stdin: request.prompt,
      signal: request.signal,
      ...(request.readableDirs[0] === undefined ? {} : { cwd: request.readableDirs[0] }),
    });
    for await (const line of lines) {
      const event = parseJsonLine(line);
      if (event === null) continue;
      const text = claudeEventText(event, state);
      if (text !== null && text !== "") yield text;
    }
  }
}
