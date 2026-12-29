export type ProviderId = "claude-cli" | "codex-cli" | "gemini-cli" | "anthropic-api" | "openai-api" | "gemini-api";

export const providerIds: readonly ProviderId[] = ["claude-cli", "codex-cli", "gemini-cli", "anthropic-api", "openai-api", "gemini-api"];

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && (providerIds as readonly string[]).includes(value);
}

export interface CompletionRequest {
  readonly system: string;
  readonly prompt: string;
  readonly readableDirs: readonly string[];
  readonly signal: AbortSignal;
}

export interface LlmProvider {
  readonly id: ProviderId;
  complete(request: CompletionRequest): AsyncIterable<string>;
}

export interface ContextSnapshot {
  readonly text: string;
  readonly readableDirs: readonly string[];
  readonly warnings: readonly string[];
}

export interface ContextSource {
  load(paths: readonly string[]): Promise<ContextSnapshot>;
}
