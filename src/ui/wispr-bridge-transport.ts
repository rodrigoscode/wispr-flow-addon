import type { ServerEvent, StateResponse } from "../shared/api.ts";
import { bridgeQueryName, bridgeValueName, catchUp, type BridgeEvents, type BridgeHttpResponse, type Cursor } from "../shared/bridge.ts";
import type { Transport } from "./api-client.ts";

interface StoreMessage {
  readonly type?: unknown;
  readonly requestId?: unknown;
  readonly valueName?: unknown;
  readonly data?: unknown;
  readonly error?: unknown;
}

const requestTimeoutMs = 20_000;

export function wisprBridgeTransport(): Transport {
  const pending = new Map<string, { resolve: (value: BridgeHttpResponse) => void; reject: (error: Error) => void; timer: number }>();
  const valueListeners = new Set<(value: BridgeEvents) => void>();
  let counter = 0;

  window.addEventListener("message", (event: MessageEvent<StoreMessage>) => {
    if (event.source !== window.parent) return;
    const message = event.data;
    if (message.type === "queryResult" && typeof message.requestId === "string") {
      const entry = pending.get(message.requestId);
      if (entry === undefined) return;
      pending.delete(message.requestId);
      window.clearTimeout(entry.timer);
      if (typeof message.error === "string" && message.error !== "") entry.reject(new Error(message.error));
      else entry.resolve(message.data as BridgeHttpResponse);
    } else if (message.type === "valueResult" && message.valueName === bridgeValueName && message.data !== undefined) {
      for (const listener of valueListeners) listener(message.data as BridgeEvents);
    }
  });

  const transport: Transport = {
    request(request) {
      const requestId = `wa-${Date.now()}-${++counter}`;
      return new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => {
          pending.delete(requestId);
          reject(new Error("Sem resposta da extensão do Wispr"));
        }, requestTimeoutMs);
        pending.set(requestId, { resolve, reject, timer });
        window.parent.postMessage({ type: "invokeQuery", queryName: bridgeQueryName, args: request, requestId }, "*");
      });
    },
    subscribe(onEvent, onConnection) {
      let cursor: Cursor | null = null;
      let connected: boolean | null = null;
      const resync = async () => {
        const response = await transport.request({ method: "GET", path: "/api/state" });
        if (response.status === 200) onEvent({ type: "state", state: response.body as StateResponse } satisfies ServerEvent);
      };
      const listener = (value: BridgeEvents) => {
        if (value.connected !== connected) {
          connected = value.connected;
          onConnection(value.connected);
        }
        if (!value.connected) return;
        const result = catchUp(value, cursor);
        cursor = result.cursor;
        if (result.needsResync) void resync().catch(() => onConnection(false));
        else for (const event of result.events) onEvent(event);
      };
      valueListeners.add(listener);
      window.parent.postMessage({ type: "subscribeValue", valueName: bridgeValueName }, "*");
      return () => valueListeners.delete(listener);
    },
  };
  return transport;
}
