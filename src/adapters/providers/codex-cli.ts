import { tmpdir } from "node:os";
import type { CompletionRequest, LlmProvider } from "../../core/ports.ts";
import { asRecord, parseJsonLine, stringAt, type JsonRecord } from "./json-lines.ts";
import { streamProcessLines } from "./process.ts";

export interface CodexCliOptions {
  readonly command: string;
  readonly model: string | null;
}

export function codexCliArgs(request: Pick<CompletionRequest, "readableDirs">, model: string | null): string[] {
  const args = ["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "--cd", request.readableDirs[0] ?? tmpdir()];
  for (const dir of request.readableDirs.slice(1)) args.push("--add-dir", dir);
  if (model !== null && model !== "") args.push("--model", model);
  args.push("-");
  return args;
}

export function codexPrompt(request: Pick<CompletionRequest, "system" | "prompt">): string {
  return `<instrucoes_do_sistema>\n${request.system}\n</instrucoes_do_sistema>\n\n${request.prompt}`;
}

export function codexEventText(event: JsonRecord): string | null {
  const type = stringAt(event, "type");
  if (type === "item.completed") {
    const item = asRecord(event["item"]);
    return stringAt(item, "type") === "agent_message" ? stringAt(item, "text") : null;
  }
  if (type === "error" || type === "turn.failed") {
    const nested = asRecord(event["error"]);
    throw new Error(stringAt(event, "message") ?? stringAt(nested, "message") ?? "Codex retornou erro");
  }
  return null;
}

export class CodexCliProvider implements LlmProvider {
  readonly id = "codex-cli" as const;
  readonly #options: CodexCliOptions;

  constructor(options: CodexCliOptions) {
    this.#options = options;
  }

  async *complete(request: CompletionRequest): AsyncIterable<string> {
    let messages = 0;
    const lines = streamProcessLines({ command: this.#options.command, args: codexCliArgs(request, this.#options.model), stdin: codexPrompt(request), signal: request.signal });
    for await (const line of lines) {
      const event = parseJsonLine(line);
      if (event === null) continue;
      const text = codexEventText(event);
      if (text === null || text === "") continue;
      yield messages === 0 ? text : `\n\n${text}`;
      messages++;
    }
  }
}
