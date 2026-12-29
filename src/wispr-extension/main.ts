import { wisprRenderFiles, type WisprForwardedEvent, type WisprHello } from "../shared/api.ts";
import { bridgeQueryName, bridgeValueName } from "../shared/bridge.ts";
import { DaemonBridge, parseBridgeRequest } from "./daemon-bridge.ts";
import type { WisprExtension, WisprExtensionHost } from "./wispr-host.ts";

declare const __DAEMON_URL__: string;
declare const __EXTENSION_VERSION__: string;

const timers = new Set<NodeJS.Timeout>();
const pendingChunks: unknown[] = [];
let bridge: DaemonBridge | null = null;

async function post(path: string, body: WisprHello | WisprForwardedEvent): Promise<void> {
  await fetch(`${__DAEMON_URL__}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
}

function every(ms: number, task: () => void): void {
  timers.add(setInterval(task, ms));
}

const extension: WisprExtension = {
  async main(host: WisprExtensionHost) {
    const store = host.store;
    bridge = new DaemonBridge(__DAEMON_URL__, () => store?.invalidateValue?.(bridgeValueName));
    const active = bridge;
    store?.registerValue?.(bridgeValueName, () => active.ring.snapshot());
    store?.registerQuery?.(bridgeQueryName, (args) => active.request(parseBridgeRequest(args)));
    active.start();

    host.registerNotepadTab?.({ title: "Assistente", renderFileName: wisprRenderFiles.notepadTab });
    host.hub?.registerPage?.({ id: "assistant", title: "Assistente IA", renderFileName: wisprRenderFiles.hubPage });
    host.onNotetakerStateChange?.((event) => void post("/api/wispr/event", { kind: "notetakerState", event }));
    host.onNotetakerTranscriptChunk?.((event) => pendingChunks.push(event));
    every(1_000, () => {
      for (const event of pendingChunks.splice(0)) void post("/api/wispr/event", { kind: "transcriptChunk", event });
    });
    const hello = () => void post("/api/wispr/hello", { extensionVersion: __EXTENSION_VERSION__ });
    hello();
    every(30_000, hello);
    await Promise.resolve();
  },
  dispose() {
    bridge?.stop();
    for (const timer of timers) clearInterval(timer);
    timers.clear();
  },
};

export default extension;
