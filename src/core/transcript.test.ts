import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TranscriptBuffer, formatTranscript, speakerLabel, type Utterance } from "./transcript.ts";

function utterance(id: string, startEpochMs: number, text: string): Utterance {
  return { id, meetingId: "m", text, speakerId: "1001", speakerName: null, source: "system", startEpochMs, endEpochMs: startEpochMs + 1 };
}

describe("TranscriptBuffer", () => {
  it("diferencia fala nova, alterada e repetida", () => {
    const buffer = new TranscriptBuffer();
    assert.equal(buffer.upsert(utterance("a", 1, "oi")), "added");
    assert.equal(buffer.upsert(utterance("a", 1, "oi")), "unchanged");
    assert.equal(buffer.upsert(utterance("a", 1, "oi, tudo bem")), "updated");
  });

  it("ordena por início e corta pelo orçamento de caracteres a partir do fim", () => {
    const buffer = new TranscriptBuffer();
    buffer.upsert(utterance("c", 3, "ccc"));
    buffer.upsert(utterance("a", 1, "aaa"));
    buffer.upsert(utterance("b", 2, "bbb"));
    assert.deepEqual(buffer.ordered().map((u) => u.id), ["a", "b", "c"]);
    assert.deepEqual(buffer.tail(7).map((u) => u.id), ["b", "c"]);
  });
});

describe("speakerLabel", () => {
  it("usa o nome, depois 'Você' para o microfone, depois o id", () => {
    assert.equal(speakerLabel({ speakerName: "Ana", source: "system", speakerId: "1" }), "Ana");
    assert.equal(speakerLabel({ speakerName: null, source: "mic", speakerId: "1" }), "Você");
    assert.equal(speakerLabel({ speakerName: null, source: "system", speakerId: "7" }), "Participante 7");
  });

  it("formata uma linha por fala", () => {
    assert.equal(formatTranscript([utterance("a", 1, " oi ")]), "Participante 1001: oi");
  });
});
