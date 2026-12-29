import type { CompletionRequest, LlmProvider, ProviderId } from "../../core/ports.ts";
import { asRecord, parseJsonLine, stringAt, type JsonRecord } from "./json-lines.ts";
import { readServerSentEvents } from "../../shared/sse.ts";

export interface HttpProviderOptions {
  readonly apiKey: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
}

const maxOutputTokens = 1_024;

async function* streamJsonEvents(response: Response): AsyncGenerator<JsonRecord> {
  if (!response.ok || response.body === null) {
    const detail = (await response.text().catch(() => "")).slice(0, 500);
    throw new Error(`HTTP ${response.status}${detail === "" ? "" : `: ${detail}`}`);
  }
  for await (const event of readServerSentEvents(response.body)) {
    if (event.data === "[DONE]") return;
    const record = parseJsonLine(event.data);
    if (record !== null) yield record;
  }
}

function errorIn(record: JsonRecord): string | null {
  const error = asRecord(record["error"]);
  return error === null ? null : stringAt(error, "message") ?? JSON.stringify(error);
}

export class AnthropicApiProvider implements LlmProvider {
  readonly id: ProviderId = "anthropic-api";
  readonly #options: HttpProviderOptions;

  constructor(options: HttpProviderOptions) {
    this.#options = options;
  }

  async *complete(request: CompletionRequest): AsyncIterable<string> {
    const response = await (this.#options.fetch ?? fetch)(`${this.#options.baseUrl}/v1/messages`, {
      method: "POST",
      signal: request.signal,
      headers: { "content-type": "application/json", "x-api-key": this.#options.apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: this.#options.model, max_tokens: maxOutputTokens, stream: true, system: request.system, messages: [{ role: "user", content: request.prompt }] }),
    });
    for await (const record of streamJsonEvents(response)) {
      const failure = errorIn(record);
      if (failure !== null) throw new Error(failure);
      const delta = asRecord(record["delta"]);
      if (stringAt(record, "type") === "content_block_delta" && stringAt(delta, "type") === "text_delta") {
        const text = stringAt(delta, "text");
        if (text !== null) yield text;
      }
    }
  }
}

export class OpenAiCompatibleProvider implements LlmProvider {
  readonly id: ProviderId = "openai-api";
  readonly #options: HttpProviderOptions;

  constructor(options: HttpProviderOptions) {
    this.#options = options;
  }

  async *complete(request: CompletionRequest): AsyncIterable<string> {
    const response = await (this.#options.fetch ?? fetch)(`${this.#options.baseUrl}/chat/completions`, {
      method: "POST",
      signal: request.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${this.#options.apiKey}` },
      body: JSON.stringify({ model: this.#options.model, stream: true, messages: [{ role: "system", content: request.system }, { role: "user", content: request.prompt }] }),
    });
    for await (const record of streamJsonEvents(response)) {
      const failure = errorIn(record);
      if (failure !== null) throw new Error(failure);
      const choices = record["choices"];
      const first = Array.isArray(choices) ? asRecord(choices[0]) : null;
      const text = stringAt(asRecord(first?.["delta"] ?? null), "content");
      if (text !== null && text !== "") yield text;
    }
  }
}

export class GeminiApiProvider implements LlmProvider {
  readonly id: ProviderId = "gemini-api";
  readonly #options: HttpProviderOptions;

  constructor(options: HttpProviderOptions) {
    this.#options = options;
  }

  async *complete(request: CompletionRequest): AsyncIterable<string> {
    const url = `${this.#options.baseUrl}/v1beta/models/${encodeURIComponent(this.#options.model)}:streamGenerateContent?alt=sse`;
    const response = await (this.#options.fetch ?? fetch)(url, {
      method: "POST",
      signal: request.signal,
      headers: { "content-type": "application/json", "x-goog-api-key": this.#options.apiKey },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: request.system }] }, contents: [{ role: "user", parts: [{ text: request.prompt }] }] }),
    });
    for await (const record of streamJsonEvents(response)) {
      const failure = errorIn(record);
      if (failure !== null) throw new Error(failure);
      const candidates = record["candidates"];
      const content = asRecord(Array.isArray(candidates) ? asRecord(candidates[0])?.["content"] ?? null : null);
      const parts = content?.["parts"];
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        const text = stringAt(asRecord(part), "text");
        if (text !== null && text !== "") yield text;
      }
    }
  }
}
