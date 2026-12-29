import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Utterance } from "../../core/transcript.ts";
import { parseLiveTranscript, supportedSchemaVersions } from "./live-transcript.ts";
import { liveTranscriptFileName } from "./paths.ts";

export interface MeetingWatcherOptions {
  readonly meetingsDir: string;
  readonly pollMs: number;
  readonly onUtterances: (meetingId: string, utterances: readonly Utterance[]) => void;
  readonly onWarning: (message: string) => void;
}

export interface WatchedMeeting {
  readonly meetingId: string;
  readonly path: string;
  readonly modifiedAtMs: number;
}

export async function findLatestMeeting(meetingsDir: string): Promise<WatchedMeeting | null> {
  let entries: string[];
  try {
    entries = await readdir(meetingsDir);
  } catch {
    return null;
  }
  const candidates = await Promise.all(entries.map(async (meetingId) => {
    const path = join(meetingsDir, meetingId, liveTranscriptFileName);
    try {
      const info = await stat(path);
      return { meetingId, path, modifiedAtMs: info.mtimeMs };
    } catch {
      return null;
    }
  }));
  let latest: WatchedMeeting | null = null;
  for (const candidate of candidates) {
    if (candidate !== null && (latest === null || candidate.modifiedAtMs > latest.modifiedAtMs)) latest = candidate;
  }
  return latest;
}

export class MeetingWatcher {
  readonly #options: MeetingWatcherOptions;
  #timer: NodeJS.Timeout | null = null;
  #pinnedMeetingId: string | null = null;
  #lastSignature = "";
  #warnedVersions = new Set<number>();
  #ticking = false;

  constructor(options: MeetingWatcherOptions) {
    this.#options = options;
  }

  start(): void {
    if (this.#timer !== null) return;
    void this.tick();
    this.#timer = setInterval(() => void this.tick(), this.#options.pollMs);
  }

  stop(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }

  pinMeeting(meetingId: string | null): void {
    this.#pinnedMeetingId = meetingId;
    this.#lastSignature = "";
  }

  async tick(): Promise<void> {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      const meeting = await this.#currentMeeting();
      if (meeting === null) return;
      const info = await stat(meeting.path).catch(() => null);
      if (info === null) return;
      const signature = `${meeting.meetingId}:${info.mtimeMs}:${info.size}`;
      if (signature === this.#lastSignature) return;
      const content = await readFile(meeting.path, "utf8");
      const parsed = parseLiveTranscript(meeting.meetingId, content);
      if (parsed.schemaVersion !== null && !supportedSchemaVersions.includes(parsed.schemaVersion) && !this.#warnedVersions.has(parsed.schemaVersion)) {
        this.#warnedVersions.add(parsed.schemaVersion);
        this.#options.onWarning(`live.ndjson com esquema v${parsed.schemaVersion}, testado só com v${supportedSchemaVersions.join(", v")}. Rode "wispr-assistant doctor".`);
      }
      this.#lastSignature = signature;
      this.#options.onUtterances(meeting.meetingId, parsed.utterances);
    } finally {
      this.#ticking = false;
    }
  }

  async #currentMeeting(): Promise<WatchedMeeting | null> {
    if (this.#pinnedMeetingId !== null) {
      const path = join(this.#options.meetingsDir, this.#pinnedMeetingId, liveTranscriptFileName);
      return { meetingId: this.#pinnedMeetingId, path, modifiedAtMs: 0 };
    }
    return findLatestMeeting(this.#options.meetingsDir);
  }
}
