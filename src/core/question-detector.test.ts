import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { QuestionDetector, isLikelyQuestion, type DetectionSettings } from "./question-detector.ts";
import type { Utterance } from "./transcript.ts";

const settings: DetectionSettings = { mode: "auto", sources: ["system"], minWords: 3, cooldownMs: 5_000, maxAgeMs: 60_000 };

function utterance(overrides: Partial<Utterance> = {}): Utterance {
  return {
    id: "u1", meetingId: "m1", text: "Você consegue usar o Fast Whisper da OpenAI?", speakerId: "1002", speakerName: null, source: "system",
    startEpochMs: 1_000, endEpochMs: 2_000, ...overrides,
  };
}

describe("isLikelyQuestion", () => {
  const questions = [
    "Cara, você consegue utilizar o Fast Whisper da OpenAI? Isso aqui é ou não, porque a minha placa de vídeo é lenta.",
    "qual é o prazo do projeto",
    "E como a gente faz o deploy disso",
    "Alguém sabe quanto custa a licença",
    "Será que dá pra migrar até sexta",
    "Ok so how do we handle retries here",
    "What do you think about the new pricing",
    "Tudo certo. Por que o build quebrou ontem",
  ];
  for (const text of questions) it(`detecta: ${text}`, () => assert.equal(isLikelyQuestion(text), true));

  const statements = [
    "Aqui é o Wispr, direto na minha máquina, que eu não preciso abrir nada.",
    "Vamos começar a reunião agora.",
    "I think we should ship it on Friday.",
    "Como eu disse, o deploy é amanhã",
    "Quando eu rodo o build ele quebra",
    "ok?",
  ];
  for (const text of statements) it(`ignora: ${text}`, () => assert.equal(isLikelyQuestion(text), false));
});

describe("QuestionDetector", () => {
  it("dispara uma única vez por fala", () => {
    const detector = new QuestionDetector();
    assert.equal(detector.consider(utterance(), settings, 3_000), true);
    assert.equal(detector.consider(utterance(), settings, 30_000), false);
  });

  it("respeita o intervalo mínimo entre perguntas", () => {
    const detector = new QuestionDetector();
    assert.equal(detector.consider(utterance({ id: "a" }), settings, 3_000), true);
    assert.equal(detector.consider(utterance({ id: "b", endEpochMs: 4_000 }), settings, 4_000), false);
    assert.equal(detector.consider(utterance({ id: "c", endEpochMs: 9_000 }), settings, 9_000), true);
  });

  it("ignora falas antigas para não responder o histórico ao abrir", () => {
    const detector = new QuestionDetector();
    assert.equal(detector.consider(utterance({ endEpochMs: 0 }), settings, 120_000), false);
  });

  it("ignora fontes não selecionadas e o modo manual", () => {
    const detector = new QuestionDetector();
    assert.equal(detector.consider(utterance({ source: "mic" }), settings, 3_000), false);
    assert.equal(detector.consider(utterance(), { ...settings, mode: "manual" }, 3_000), false);
  });
});
