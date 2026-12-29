export type SpeakerSource = "mic" | "system" | "unknown";

export interface Utterance {
  readonly id: string;
  readonly meetingId: string;
  readonly text: string;
  readonly speakerId: string;
  readonly speakerName: string | null;
  readonly source: SpeakerSource;
  readonly startEpochMs: number;
  readonly endEpochMs: number;
}

export type UpsertResult = "added" | "updated" | "unchanged";

export class TranscriptBuffer {
  readonly #byId = new Map<string, Utterance>();

  upsert(utterance: Utterance): UpsertResult {
    const previous = this.#byId.get(utterance.id);
    this.#byId.set(utterance.id, utterance);
    if (previous === undefined) return "added";
    const changed = previous.text !== utterance.text || previous.speakerName !== utterance.speakerName;
    return changed ? "updated" : "unchanged";
  }

  get(id: string): Utterance | undefined {
    return this.#byId.get(id);
  }

  get size(): number {
    return this.#byId.size;
  }

  ordered(): Utterance[] {
    return [...this.#byId.values()].sort((a, b) => a.startEpochMs - b.startEpochMs);
  }

  tail(maxChars: number): Utterance[] {
    const ordered = this.ordered();
    const picked: Utterance[] = [];
    let budget = maxChars;
    for (let index = ordered.length - 1; index >= 0; index--) {
      const utterance = ordered[index];
      if (utterance === undefined || utterance.text.length > budget) break;
      picked.push(utterance);
      budget -= utterance.text.length;
    }
    return picked.reverse();
  }

  clear(): void {
    this.#byId.clear();
  }
}

export function speakerLabel(utterance: Pick<Utterance, "speakerName" | "source" | "speakerId">): string {
  if (utterance.speakerName !== null && utterance.speakerName.trim() !== "") return utterance.speakerName.trim();
  if (utterance.source === "mic") return "Você";
  return `Participante ${utterance.speakerId}`;
}

export function formatTranscript(utterances: readonly Utterance[]): string {
  return utterances.map((utterance) => `${speakerLabel(utterance)}: ${utterance.text.trim()}`).join("\n");
}
