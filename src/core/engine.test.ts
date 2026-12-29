import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AssistantEngine, type EngineSettings } from "./engine.ts";
import type { CompletionRequest, LlmProvider } from "./ports.ts";
import type { Utterance } from "./transcript.ts";

const settings: EngineSettings = {
  detection: { mode: "auto", sources: ["system"], minWords: 3, cooldownMs: 0, maxAgeMs: 60_000 },
  instructions: "Sou dev backend.",
  attachments: ["/docs"],
  transcriptWindowChars: 10_000,
  maxConcurrentAnswers: 1,
};

function scriptedProvider(chunks: readonly string[], seen: CompletionRequest[] = []): LlmProvider {
  return {
    id: "claude-cli",
    async *complete(request) {
      seen.push(request);
      for (const chunk of chunks) {
        await Promise.resolve();
        if (request.signal.aborted) return;
        yield chunk;
      }
    },
  };
}

function hangingProvider(): LlmProvider {
  return {
    id: "codex-cli",
    async *complete(request) {
      yield "parcial";
      await new Promise((resolve) => request.signal.addEventListener("abort", resolve, { once: true }));
    },
  };
}

function utterance(id: string, text: string): Utterance {
  return { id, meetingId: "m1", text, speakerId: "1002", speakerName: null, source: "system", startEpochMs: 900, endEpochMs: 1_000 };
}

function engineWith(provider: LlmProvider, overrides: Partial<EngineSettings> = {}): AssistantEngine {
  let next = 0;
  return new AssistantEngine({
    provider: () => provider,
    context: { load: (paths) => Promise.resolve({ text: `arquivos: ${paths.join(",")}`, readableDirs: ["/docs"], warnings: [] }) },
    settings: () => ({ ...settings, ...overrides }),
    now: () => 1_500,
    newId: () => `q${++next}`,
  });
}

async function settle(engine: AssistantEngine, questionId: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const answer = engine.snapshot().answers.find((a) => a.questionId === questionId);
    if (answer !== undefined && answer.status !== "streaming") return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("answer did not settle");
}

describe("AssistantEngine", () => {
  it("detecta a pergunta na transcrição e transmite a resposta com contexto", async () => {
    const seen: CompletionRequest[] = [];
    const engine = engineWith(scriptedProvider(["Use ", "o faster-whisper."], seen));
    engine.ingest(utterance("u1", "Bom dia pessoal."));
    engine.ingest(utterance("u2", "Você consegue usar o Fast Whisper da OpenAI?"));
    const [question] = engine.snapshot().questions;
    assert.ok(question);
    assert.equal(question.origin, "auto");
    await settle(engine, question.id);
    const answer = engine.snapshot().answers[0];
    assert.ok(answer);
    assert.equal(answer.text, "Use o faster-whisper.");
    assert.equal(answer.status, "done");
    const request = seen[0];
    assert.ok(request);
    assert.match(request.system, /Sou dev backend\./);
    assert.match(request.prompt, /arquivos: \/docs/);
    assert.match(request.prompt, /Participante 1002: Bom dia pessoal\./);
    assert.deepEqual(request.readableDirs, ["/docs"]);
  });

  it("não responde sozinho no modo manual, mas responde quando o usuário pede", async () => {
    const engine = engineWith(scriptedProvider(["ok"]), { detection: { ...settings.detection, mode: "manual" } });
    engine.ingest(utterance("u1", "Qual é o prazo do projeto?"));
    assert.equal(engine.snapshot().questions.length, 0);
    const question = engine.askAboutUtterance("u1");
    assert.ok(question);
    await settle(engine, question.id);
    assert.equal(engine.snapshot().answers[0]?.text, "ok");
  });

  it("cancela a resposta mais antiga quando passa do limite de respostas simultâneas", async () => {
    const engine = engineWith(hangingProvider());
    const first = engine.ask("Primeira pergunta longa?");
    await new Promise((resolve) => setImmediate(resolve));
    const second = engine.ask("Segunda pergunta longa?");
    await settle(engine, first.id);
    assert.equal(engine.snapshot().answers.find((a) => a.questionId === first.id)?.status, "cancelled");
    assert.ok(engine.cancel(second.id));
    await settle(engine, second.id);
    assert.equal(engine.snapshot().answers.find((a) => a.questionId === second.id)?.status, "cancelled");
  });

  it("reporta erro do provedor sem derrubar o motor", async () => {
    const engine = new AssistantEngine({
      provider: () => { throw new Error("Configure uma chave para anthropic-api"); },
      context: { load: () => Promise.resolve({ text: "", readableDirs: [], warnings: [] }) },
      settings: () => settings,
      now: () => 0,
      newId: () => "q",
    });
    engine.ask("Funciona?");
    await settle(engine, "q");
    assert.equal(engine.snapshot().answers[0]?.error, "Configure uma chave para anthropic-api");
  });

  it("troca de reunião limpa a transcrição", () => {
    const engine = engineWith(scriptedProvider([]));
    engine.ingest(utterance("u1", "Bom dia."));
    engine.ingest({ ...utterance("u9", "Outra reunião."), meetingId: "m2" });
    const snapshot = engine.snapshot();
    assert.equal(snapshot.meetingId, "m2");
    assert.deepEqual(snapshot.utterances.map((u) => u.id), ["u9"]);
  });
});
