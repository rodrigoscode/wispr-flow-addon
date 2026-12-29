import type { CompletionRequest, LlmProvider } from "../../core/ports.ts";
import { codexPrompt } from "./codex-cli.ts";
import { streamProcessLines } from "./process.ts";

export interface GeminiCliOptions {
  readonly command: string;
  readonly model: string | null;
}

export function geminiCliArgs(request: Pick<CompletionRequest, "readableDirs">, model: string | null): string[] {
  const args = ["--prompt", ""];
  if (model !== null && model !== "") args.push("--model", model);
  if (request.readableDirs.length > 0) args.push("--include-directories", request.readableDirs.join(","));
  return args;
}

export class GeminiCliProvider implements LlmProvider {
  readonly id = "gemini-cli" as const;
  readonly #options: GeminiCliOptions;

  constructor(options: GeminiCliOptions) {
    this.#options = options;
  }

  async *complete(request: CompletionRequest): AsyncIterable<string> {
    let first = true;
    const lines = streamProcessLines({ command: this.#options.command, args: geminiCliArgs(request, this.#options.model), stdin: codexPrompt(request), signal: request.signal });
    for await (const line of lines) {
      yield first ? line : `\n${line}`;
      first = false;
    }
  }
}
