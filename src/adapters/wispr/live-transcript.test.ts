import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parseLiveTranscript, supportedSchemaVersions } from "./live-transcript.ts";

const fixture = readFileSync(new URL("./fixtures/live-v3.ndjson", import.meta.url), "utf8");

describe("parseLiveTranscript (contrato do live.ndjson do Wispr Flow)", () => {
  const parsed = parseLiveTranscript("meeting-1", fixture);

  it("lê a versão do esquema e ela está entre as suportadas", () => {
    assert.equal(parsed.schemaVersion, 3);
    assert.ok(supportedSchemaVersions.includes(parsed.schemaVersion));
  });

  it("extrai só as falas, ignorando meta e marcadores", () => {
    assert.deepEqual(parsed.utterances.map((u) => u.id), ["b9bb2f7d-0001", "36fc5d73-0002", "9a0c-0003"]);
  });

  it("mapeia orador, fonte e horários", () => {
    const second = parsed.utterances[1];
    const third = parsed.utterances[2];
    assert.ok(second && third);
    assert.deepEqual(second, {
      id: "36fc5d73-0002", meetingId: "meeting-1", text: "Você consegue usar o Fast Whisper da OpenAI? Minha placa de vídeo é lenta.",
      speakerId: "1002", speakerName: "Ana", source: "system", startEpochMs: 1798493269922, endEpochMs: 1798493276582,
    });
    assert.equal(third.source, "mic");
    assert.equal(third.speakerName, null);
  });

  it("tolera linha truncada (arquivo sendo regravado) e campos novos", () => {
    assert.equal(parsed.skippedLines, 1);
  });
});
