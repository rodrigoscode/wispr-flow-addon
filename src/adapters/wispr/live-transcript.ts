import type { SpeakerSource, Utterance } from "../../core/transcript.ts";

export interface ParsedLiveTranscript {
  readonly utterances: readonly Utterance[];
  readonly schemaVersion: number | null;
  readonly skippedLines: number;
}

export const supportedSchemaVersions: readonly number[] = [3];

type JsonObject = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toSource(value: unknown): SpeakerSource {
  return value === "mic" || value === "system" ? value : "unknown";
}

function toNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function toUtterance(meetingId: string, entry: JsonObject): Utterance | null {
  const { id, text } = entry;
  if (typeof id !== "string" || typeof text !== "string" || text.trim() === "") return null;
  const speaker = isObject(entry["speaker"]) ? entry["speaker"] : {};
  const speakerId = speaker["id"];
  const speakerName = speaker["name"];
  const startEpochMs = toNumber(entry["startEpochMs"], 0);
  return {
    id,
    meetingId,
    text: text.trim(),
    speakerId: typeof speakerId === "number" || typeof speakerId === "string" ? String(speakerId) : "?",
    speakerName: typeof speakerName === "string" && speakerName.trim() !== "" ? speakerName.trim() : null,
    source: toSource(speaker["source"]),
    startEpochMs,
    endEpochMs: toNumber(entry["endEpochMs"], startEpochMs),
  };
}

export function parseLiveTranscript(meetingId: string, content: string): ParsedLiveTranscript {
  const utterances: Utterance[] = [];
  let schemaVersion: number | null = null;
  let skippedLines = 0;
  for (const line of content.split("\n")) {
    if (line.trim() === "") continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      skippedLines++;
      continue;
    }
    if (!isObject(entry)) {
      skippedLines++;
      continue;
    }
    const meta = entry["meta"];
    if (isObject(meta)) {
      if (typeof meta["v"] === "number") schemaVersion = meta["v"];
      continue;
    }
    if (typeof entry["marker"] === "string") continue;
    const utterance = toUtterance(meetingId, entry);
    if (utterance === null) skippedLines++;
    else utterances.push(utterance);
  }
  return { utterances, schemaVersion, skippedLines };
}
