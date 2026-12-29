import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CompletionRequest, LlmProvider } from "../../core/ports.ts";
import { claudeCliArgs, claudeEventText } from "./claude-cli.ts";
import { codexCliArgs, codexEventText } from "./codex-cli.ts";
import { AnthropicApiProvider, GeminiApiProvider, OpenAiCompatibleProvider } from "./http-providers.ts";
import { parseJsonLine } from "./json-lines.ts";

const request: CompletionRequest = { system: "sys", prompt: "Qual o prazo?", readableDirs: [], signal: new AbortController().signal };

async function collect(provider: LlmProvider): Promise<string> {
  let text = "";
  for await (const chunk of provider.complete(request)) text += chunk;
  return text;
}

function sseFetch(events: readonly string[], seen: { url: string; init: RequestInit }[] = []): typeof fetch {
  return (input, init) => {
    seen.push({ url: input instanceof Request ? input.url : input.toString(), init: init ?? {} });
    const body = events.map((data) => `data: ${data}\n\n`).join("");
    return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
  };
}

describe("claude CLI (formato stream-json observado no claude 2.1)", () => {
  const events = [
    '{"type":"system","subtype":"init"}',
    '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok "}}}',
    '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"tudo bem"}}}',
    '{"type":"result","subtype":"success","is_error":false,"result":"ok tudo bem"}',
  ];

  it("usa só os deltas quando houve streaming", () => {
    const state = { streamedText: false };
    const texts = events.map((line) => parseJsonLine(line)).flatMap((event) => (event === null ? [] : [claudeEventText(event, state)]));
    assert.equal(texts.filter((text) => text !== null).join(""), "ok tudo bem");
  });

  it("cai para o result quando não houve deltas", () => {
    const event = parseJsonLine('{"type":"result","is_error":false,"result":"resposta"}');
    assert.ok(event);
    assert.equal(claudeEventText(event, { streamedText: false }), "resposta");
  });

  it("propaga erro do result", () => {
    const event = parseJsonLine('{"type":"result","is_error":true,"result":"Not logged in"}');
    assert.ok(event);
    assert.throws(() => claudeEventText(event, { streamedText: false }), /Not logged in/);
  });

  it("libera só ferramentas de leitura quando há pastas anexadas", () => {
    assert.deepEqual(claudeCliArgs({ system: "s", readableDirs: [] }, null).slice(-2), ["--tools", ""]);
    const withDirs = claudeCliArgs({ system: "s", readableDirs: ["/a", "/b"] }, "sonnet");
    assert.deepEqual(withDirs.slice(-3), ["--add-dir", "/a", "/b"]);
    assert.ok(withDirs.includes("sonnet"));
  });
});

describe("codex CLI (formato --json observado no codex exec)", () => {
  it("extrai a mensagem final do agente", () => {
    const event = parseJsonLine('{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"ok","phase":"final_answer"}}');
    assert.ok(event);
    assert.equal(codexEventText(event), "ok");
  });

  it("propaga falhas do turno", () => {
    const event = parseJsonLine('{"type":"turn.failed","error":{"message":"not logged in"}}');
    assert.ok(event);
    assert.throws(() => codexEventText(event), /not logged in/);
  });

  it("roda em sandbox somente leitura na pasta anexada", () => {
    const args = codexCliArgs({ readableDirs: ["/proj", "/docs"] }, null);
    assert.deepEqual(args.slice(0, 7), ["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "--cd", "/proj"]);
    assert.ok(args.includes("/docs"));
    assert.equal(args.at(-1), "-");
  });
});

describe("provedores HTTP", () => {
  it("Anthropic Messages API em streaming", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const provider = new AnthropicApiProvider({ apiKey: "k", model: "claude-sonnet-5-5", baseUrl: "https://api.anthropic.com", fetch: sseFetch([
      '{"type":"message_start","message":{}}',
      '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Sexta"}}',
      '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"-feira."}}',
      '{"type":"message_stop"}',
    ], seen) });
    assert.equal(await collect(provider), "Sexta-feira.");
    assert.equal(seen[0]?.url, "https://api.anthropic.com/v1/messages");
    const call = seen.at(0);
    assert.ok(call);
    const headers = new Headers(call.init.headers);
    assert.equal(headers.get("x-api-key"), "k");
  });

  it("OpenAI-compatível (OpenAI, OpenRouter, Ollama) em streaming", async () => {
    const provider = new OpenAiCompatibleProvider({ apiKey: "k", model: "m", baseUrl: "https://openrouter.ai/api/v1", fetch: sseFetch([
      '{"choices":[{"delta":{"role":"assistant"}}]}',
      '{"choices":[{"delta":{"content":"Sexta"}}]}',
      "[DONE]",
    ]) });
    assert.equal(await collect(provider), "Sexta");
  });

  it("Gemini API em streaming", async () => {
    const provider = new GeminiApiProvider({ apiKey: "k", model: "gemini-x", baseUrl: "https://generativelanguage.googleapis.com", fetch: sseFetch([
      '{"candidates":[{"content":{"parts":[{"text":"Sex"},{"text":"ta"}]}}]}',
    ]) });
    assert.equal(await collect(provider), "Sexta");
  });

  it("transforma erro HTTP em mensagem legível", async () => {
    const provider = new AnthropicApiProvider({ apiKey: "bad", model: "m", baseUrl: "https://x", fetch: () => Promise.resolve(new Response('{"error":{"message":"invalid x-api-key"}}', { status: 401 })) });
    await assert.rejects(collect(provider), /HTTP 401.*invalid x-api-key/);
  });
});
