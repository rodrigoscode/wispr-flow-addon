import type { ServerEvent } from "../shared/api.ts";
import { EventRing, type BridgeHttpRequest, type BridgeHttpResponse } from "../shared/bridge.ts";
import { readServerSentEvents } from "../shared/sse.ts";

const methods: readonly BridgeHttpRequest["method"][] = ["GET", "POST", "PUT", "DELETE"];

export function parseBridgeRequest(args: unknown): BridgeHttpRequest {
  if (typeof args !== "object" || args === null) throw new Error("requisição inválida");
  const { method, path, body } = args as Record<string, unknown>;
  if (typeof method !== "string" || !(methods as readonly string[]).includes(method)) throw new Error("método inválido");
  if (typeof path !== "string" || !path.startsWith("/api/") || path.includes("..")) throw new Error("caminho inválido");
  return { method: method as BridgeHttpRequest["method"], path, body };
}

export class DaemonBridge {
  readonly ring = new EventRing(500);
  readonly #baseUrl: string;
  readonly #onChange: () => void;
  #abort: AbortController | null = null;
  #stopped = false;

  constructor(baseUrl: string, onChange: () => void) {
    this.#baseUrl = baseUrl;
    this.#onChange = onChange;
  }

  async request(request: BridgeHttpRequest): Promise<BridgeHttpResponse> {
    const response = await fetch(`${this.#baseUrl}${request.path}`, {
      method: request.method,
      headers: request.body === undefined ? {} : { "content-type": "application/json" },
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
    });
    return { status: response.status, body: (await response.json().catch(() => ({}))) as unknown };
  }

  start(): void {
    void this.#loop();
  }

  stop(): void {
    this.#stopped = true;
    this.#abort?.abort();
  }

  #isStopped(): boolean {
    return this.#stopped;
  }

  async #loop(): Promise<void> {
    while (!this.#isStopped()) {
      this.#abort = new AbortController();
      try {
        const response = await fetch(`${this.#baseUrl}/api/events`, { signal: this.#abort.signal });
        if (response.body === null) throw new Error("sem corpo");
        if (this.ring.setConnected(true)) this.#onChange();
        for await (const message of readServerSentEvents(response.body)) {
          this.ring.push(JSON.parse(message.data) as ServerEvent);
          this.#onChange();
        }
      } catch {
        if (this.#isStopped()) return;
      }
      if (this.ring.setConnected(false)) this.#onChange();
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
}
