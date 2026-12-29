import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, rename, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { Utterance } from "../../core/transcript.ts";
import { MeetingWatcher, findLatestMeeting } from "./meeting-watcher.ts";

const line = (id: string, text: string) => JSON.stringify({ id, text, speaker: { id: 1001, source: "system", name: null }, startEpochMs: 1, endEpochMs: 2 }) + "\n";

async function meetingsDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "wispr-meetings-"));
  for (const [id, seconds] of [["old", 1_000], ["new", 2_000]] as const) {
    await mkdir(join(dir, id));
    const file = join(dir, id, "live.ndjson");
    await writeFile(file, '{"meta":{"v":3}}\n' + line(`${id}-1`, "oi"));
    await utimes(file, seconds, seconds);
  }
  return dir;
}

describe("MeetingWatcher", () => {
  it("escolhe a reunião com o live.ndjson modificado por último", async () => {
    assert.equal((await findLatestMeeting(await meetingsDir()))?.meetingId, "new");
  });

  it("relê o arquivo quando ele cresce ou é substituído atomicamente", async () => {
    const dir = await meetingsDir();
    const batches: { meetingId: string; utterances: readonly Utterance[] }[] = [];
    const watcher = new MeetingWatcher({ meetingsDir: dir, pollMs: 10_000, onUtterances: (meetingId, utterances) => batches.push({ meetingId, utterances }), onWarning: () => undefined });
    await watcher.tick();
    await watcher.tick();
    assert.equal(batches.length, 1);
    const file = join(dir, "new", "live.ndjson");
    await appendFile(file, line("new-2", "Qual é o prazo?"));
    await watcher.tick();
    const tmp = join(dir, "new", "live.ndjson.tmp");
    await writeFile(tmp, '{"meta":{"v":3}}\n' + line("new-1", "oi") + line("new-2", "Qual é o prazo?") + line("new-3", "Sexta."));
    await rename(tmp, file);
    await watcher.tick();
    assert.deepEqual(batches.map((batch) => batch.utterances.length), [1, 2, 3]);
    assert.ok(batches.every((batch) => batch.meetingId === "new"));
  });

  it("avisa uma vez quando o esquema muda de versão", async () => {
    const dir = await meetingsDir();
    await writeFile(join(dir, "new", "live.ndjson"), '{"meta":{"v":4}}\n' + line("x", "oi"));
    const warnings: string[] = [];
    const watcher = new MeetingWatcher({ meetingsDir: dir, pollMs: 10_000, onUtterances: () => undefined, onWarning: (message) => warnings.push(message) });
    watcher.pinMeeting("new");
    await watcher.tick();
    await appendFile(join(dir, "new", "live.ndjson"), line("y", "tchau"));
    await watcher.tick();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? "", /v4/);
  });
});
