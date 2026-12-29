import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { engineSettings } from "../core/config.ts";
import { AssistantEngine } from "../core/engine.ts";
import { providerIds } from "../core/ports.ts";
import { appDirs } from "../adapters/config/app-dirs.ts";
import { ConfigStore } from "../adapters/config/config-store.ts";
import { FileContextSource } from "../adapters/context/file-context.ts";
import { stderrLogger } from "../adapters/log.ts";
import { ProviderRegistry } from "../adapters/providers/registry.ts";
import { openSecretStore } from "../adapters/secrets/secret-store.ts";
import { MeetingWatcher } from "../adapters/wispr/meeting-watcher.ts";
import { wisprPaths } from "../adapters/wispr/paths.ts";
import type { SourceStatus } from "../shared/api.ts";
import { DaemonServer } from "./server.ts";

export interface RunningDaemon {
  readonly port: number;
  readonly stop: () => Promise<void>;
}

export interface DaemonOptions {
  readonly port?: number;
  readonly webRoot?: string;
  readonly pollMs?: number;
}

export function packageVersion(): string {
  const raw: unknown = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  const version = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)["version"] : undefined;
  return typeof version === "string" ? version : "0.0.0";
}

function meetingIdIn(event: unknown): string | null {
  if (typeof event !== "object" || event === null) return null;
  const value = (event as Record<string, unknown>)["meetingId"];
  return typeof value === "string" && value !== "" ? value : null;
}

export async function startDaemon(options: DaemonOptions = {}): Promise<RunningDaemon> {
  const log = stderrLogger("daemon");
  const dirs = appDirs();
  const wispr = wisprPaths();
  const configStore = await ConfigStore.open(dirs.config);
  for (const warning of configStore.warnings) log.warn(`config: ${warning}`);
  const secrets = await openSecretStore(dirs.config);
  const providers = new ProviderRegistry(secrets);
  const engine = new AssistantEngine({
    provider: () => providers.create(configStore.current),
    context: new FileContextSource(),
    settings: () => engineSettings(configStore.current),
    now: () => Date.now(),
    newId: () => randomUUID(),
  });

  let source: SourceStatus = { meetingsDir: wispr.meetingsDir, lastReadAtMs: null, wisprExtensionSeenAtMs: null, warnings: [] };
  const eventsLog = join(dirs.state, "wispr-events.ndjson");
  await mkdir(dirs.state, { recursive: true });

  const server = new DaemonServer({
    version: packageVersion(),
    engine,
    webRoot: options.webRoot ?? new URL("../../dist/web/", import.meta.url).pathname,
    config: () => ({ config: configStore.current, warnings: configStore.warnings }),
    replaceConfig: (input) => configStore.replace(input),
    source: () => source,
    providerStatuses: () => Promise.all(providerIds.map((id) => providers.status(configStore.current, id))),
    setSecret: (id, value) => secrets.set(id, value),
    deleteSecret: (id) => secrets.delete(id),
    onWisprHello: (version) => {
      source = { ...source, wisprExtensionSeenAtMs: Date.now() };
      server.broadcast({ type: "source", source });
      log.info(`extensão do Wispr conectada (v${version})`);
    },
    onWisprEvent: (forwarded) => {
      source = { ...source, wisprExtensionSeenAtMs: Date.now() };
      void appendFile(eventsLog, JSON.stringify({ atMs: Date.now(), ...forwarded }) + "\n").catch(() => undefined);
      if (forwarded.kind === "notetakerState") {
        const meetingId = meetingIdIn(forwarded.event);
        if (meetingId !== null) watcher.pinMeeting(meetingId);
      }
    },
  });

  const watcher = new MeetingWatcher({
    meetingsDir: wispr.meetingsDir,
    pollMs: options.pollMs ?? 500,
    onUtterances: (meetingId, utterances) => {
      if (engine.meetingId !== meetingId) engine.setMeeting(meetingId);
      for (const utterance of utterances) engine.ingest(utterance);
      source = { ...source, lastReadAtMs: Date.now() };
    },
    onWarning: (message) => {
      log.warn(message);
      source = { ...source, warnings: [...source.warnings, message] };
      server.broadcast({ type: "source", source });
    },
  });

  const port = await server.listen(options.port ?? configStore.current.port);
  watcher.start();
  log.info(`ouvindo em http://127.0.0.1:${port} · lendo ${wispr.meetingsDir} · provedor ${configStore.current.provider}`);
  return {
    port,
    stop: async () => {
      watcher.stop();
      await server.close();
    },
  };
}
