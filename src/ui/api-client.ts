import type { AssistantConfig } from "../core/config.ts";
import type { AskResponse, ProviderStatus, ServerEvent } from "../shared/api.ts";
import type { BridgeHttpRequest } from "../shared/bridge.ts";

export interface Transport {
  request(request: BridgeHttpRequest): Promise<{ readonly status: number; readonly body: unknown }>;
  subscribe(onEvent: (event: ServerEvent) => void, onConnection: (connected: boolean) => void): () => void;
}

export interface ApiClient {
  ask(text: string): Promise<AskResponse>;
  askAboutUtterance(utteranceId: string): Promise<AskResponse>;
  cancel(questionId: string): Promise<void>;
  saveConfig(config: AssistantConfig): Promise<{ readonly config: AssistantConfig; readonly warnings: readonly string[] }>;
  providers(): Promise<readonly ProviderStatus[]>;
  setSecret(providerId: string, value: string): Promise<void>;
  deleteSecret(providerId: string): Promise<void>;
  subscribe(onEvent: (event: ServerEvent) => void, onConnection: (connected: boolean) => void): () => void;
}

function errorOf(body: unknown, status: number): string {
  return typeof body === "object" && body !== null && "error" in body ? String(body.error) : `HTTP ${status}`;
}

export function createApiClient(transport: Transport): ApiClient {
  const call = async <T>(method: BridgeHttpRequest["method"], path: string, body?: unknown): Promise<T> => {
    const response = await transport.request(body === undefined ? { method, path } : { method, path, body });
    if (response.status < 200 || response.status >= 300) throw new Error(errorOf(response.body, response.status));
    return response.body as T;
  };
  return {
    ask: (text) => call("POST", "/api/ask", { text }),
    askAboutUtterance: (id) => call("POST", `/api/utterances/${encodeURIComponent(id)}/ask`),
    cancel: async (id) => {
      await call("POST", `/api/questions/${encodeURIComponent(id)}/cancel`);
    },
    saveConfig: (config) => call("PUT", "/api/config", config),
    providers: async () => (await call<{ providers: readonly ProviderStatus[] }>("GET", "/api/providers")).providers,
    setSecret: async (id, value) => {
      await call("PUT", `/api/providers/${encodeURIComponent(id)}/secret`, { value });
    },
    deleteSecret: async (id) => {
      await call("DELETE", `/api/providers/${encodeURIComponent(id)}/secret`);
    },
    subscribe: (onEvent, onConnection) => transport.subscribe(onEvent, onConnection),
  };
}

export function httpTransport(baseUrl: string): Transport {
  return {
    async request({ method, path, body }) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: body === undefined ? {} : { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: (await response.json().catch(() => ({}))) as unknown };
    },
    subscribe(onEvent, onConnection) {
      let source: EventSource | null = null;
      let retry: number | undefined;
      let closed = false;
      const connect = () => {
        source = new EventSource(`${baseUrl}/api/events`);
        source.onopen = () => onConnection(true);
        source.onmessage = (message: MessageEvent<string>) => onEvent(JSON.parse(message.data) as ServerEvent);
        source.onerror = () => {
          onConnection(false);
          source?.close();
          if (!closed) retry = window.setTimeout(connect, 2_000);
        };
      };
      connect();
      return () => {
        closed = true;
        window.clearTimeout(retry);
        source?.close();
      };
    },
  };
}
