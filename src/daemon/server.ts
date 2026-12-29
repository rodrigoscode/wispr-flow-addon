import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import type { AssistantConfig } from "../core/config.ts";
import type { AssistantEngine } from "../core/engine.ts";
import { isProviderId, providerIds } from "../core/ports.ts";
import type { ProviderStatus, ServerEvent, SourceStatus, StateResponse, WisprForwardedEvent } from "../shared/api.ts";
import { extensionOrigin } from "../shared/api.ts";
import { allowedOrigins, guardRequest } from "./http-guard.ts";

export interface DaemonServices {
  readonly version: string;
  readonly engine: AssistantEngine;
  readonly webRoot: string;
  readonly config: () => { readonly config: AssistantConfig; readonly warnings: readonly string[] };
  readonly replaceConfig: (input: unknown) => Promise<{ readonly config: AssistantConfig; readonly warnings: readonly string[] }>;
  readonly source: () => SourceStatus;
  readonly providerStatuses: () => Promise<readonly ProviderStatus[]>;
  readonly setSecret: (providerId: string, value: string) => Promise<void>;
  readonly deleteSecret: (providerId: string) => Promise<void>;
  readonly onWisprHello: (extensionVersion: string) => void;
  readonly onWisprEvent: (event: WisprForwardedEvent) => void;
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const maxBodyBytes = 1_000_000;
const contentTypes: Readonly<Record<string, string>> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

async function readJson(request: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBodyBytes) throw new HttpError(413, "corpo grande demais");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new HttpError(400, "JSON inválido");
  }
}

function field(body: unknown, key: string): unknown {
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>)[key] : undefined;
}

function requireText(body: unknown, key: string): string {
  const value = field(body, key);
  if (typeof value !== "string" || value.trim() === "") throw new HttpError(400, `campo "${key}" é obrigatório`);
  return value;
}

export class DaemonServer {
  readonly #services: DaemonServices;
  readonly #clients = new Set<ServerResponse>();
  readonly #server: Server;
  #port = 0;

  constructor(services: DaemonServices) {
    this.#services = services;
    this.#server = createServer((request, response) => void this.#handle(request, response));
    services.engine.on((event) => this.broadcast(event));
  }

  listen(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      this.#server.once("error", reject);
      this.#server.listen(port, "127.0.0.1", () => {
        const address = this.#server.address();
        this.#port = typeof address === "object" && address !== null ? address.port : port;
        resolve(this.#port);
      });
    });
  }

  close(): Promise<void> {
    for (const client of this.#clients) client.end();
    return new Promise((resolve) => this.#server.close(() => resolve()));
  }

  broadcast(event: ServerEvent): void {
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of this.#clients) client.write(payload);
  }

  state(): StateResponse {
    const { config, warnings } = this.#services.config();
    return { version: this.#services.version, snapshot: this.#services.engine.snapshot(), config, configWarnings: warnings, source: this.#services.source() };
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const decision = guardRequest({ host: request.headers.host, origin: request.headers.origin }, this.#port, allowedOrigins(this.#port, extensionOrigin));
    if (decision.corsOrigin !== null) {
      response.setHeader("access-control-allow-origin", decision.corsOrigin);
      response.setHeader("vary", "origin");
      response.setHeader("access-control-allow-headers", "content-type");
      response.setHeader("access-control-allow-methods", "GET, POST, PUT, DELETE, OPTIONS");
    }
    if (!decision.allowed) {
      this.#send(response, 403, { error: decision.reason });
      return;
    }
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    try {
      await this.#route(request, response);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      this.#send(response, status, { error: error instanceof Error ? error.message : String(error) });
    }
  }

  async #route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const method = request.method ?? "GET";
    const path = url.pathname;
    const engine = this.#services.engine;
    const segments = path.split("/").filter((segment) => segment !== "");

    if (method === "GET" && path === "/api/health") { this.#send(response, 200, { ok: true, version: this.#services.version }); return; }
    if (method === "GET" && path === "/api/state") { this.#send(response, 200, this.state()); return; }
    if (method === "GET" && path === "/api/events") { this.#openEvents(response); return; }
    if (method === "POST" && path === "/api/ask") { this.#send(response, 200, { question: engine.ask(requireText(await readJson(request), "text")) }); return; }
    if (method === "POST" && segments[0] === "api" && segments[1] === "utterances" && segments[3] === "ask" && segments[2] !== undefined) {
      const question = engine.askAboutUtterance(decodeURIComponent(segments[2]));
      if (question === null) throw new HttpError(404, "fala não encontrada");
      { this.#send(response, 200, { question }); return; }
    }
    if (method === "POST" && segments[0] === "api" && segments[1] === "questions" && segments[3] === "cancel" && segments[2] !== undefined) {
      { this.#send(response, 200, { cancelled: engine.cancel(decodeURIComponent(segments[2])) }); return; }
    }
    if (method === "GET" && path === "/api/config") { this.#send(response, 200, this.#services.config()); return; }
    if (method === "PUT" && path === "/api/config") {
      const result = await this.#services.replaceConfig(await readJson(request));
      this.broadcast({ type: "config", config: result.config, warnings: result.warnings });
      { this.#send(response, 200, result); return; }
    }
    if (method === "GET" && path === "/api/providers") { this.#send(response, 200, { providers: await this.#services.providerStatuses() }); return; }
    if (segments[0] === "api" && segments[1] === "providers" && segments[3] === "secret" && segments[2] !== undefined) {
      const providerId = segments[2];
      if (!isProviderId(providerId)) throw new HttpError(404, `provedor desconhecido; use um de: ${providerIds.join(", ")}`);
      if (method === "PUT") await this.#services.setSecret(providerId, requireText(await readJson(request), "value"));
      else if (method === "DELETE") await this.#services.deleteSecret(providerId);
      else throw new HttpError(405, "método não suportado");
      { this.#send(response, 200, { ok: true }); return; }
    }
    if (method === "POST" && path === "/api/wispr/hello") {
      const version = field(await readJson(request), "extensionVersion");
      this.#services.onWisprHello(typeof version === "string" ? version : "unknown");
      { this.#send(response, 200, { ok: true }); return; }
    }
    if (method === "POST" && path === "/api/wispr/event") {
      const body = await readJson(request);
      const kind = field(body, "kind");
      if (kind !== "notetakerState" && kind !== "transcriptChunk") throw new HttpError(400, "kind inválido");
      this.#services.onWisprEvent({ kind, event: field(body, "event") });
      { this.#send(response, 200, { ok: true }); return; }
    }
    if (method === "GET" && !path.startsWith("/api/")) return this.#serveStatic(path, response);
    throw new HttpError(404, "rota não encontrada");
  }

  #openEvents(response: ServerResponse): void {
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    response.write(`data: ${JSON.stringify({ type: "state", state: this.state() } satisfies ServerEvent)}\n\n`);
    this.#clients.add(response);
    const heartbeat = setInterval(() => response.write(": ping\n\n"), 15_000);
    response.on("close", () => {
      clearInterval(heartbeat);
      this.#clients.delete(response);
    });
  }

  async #serveStatic(path: string, response: ServerResponse): Promise<void> {
    const relative = path === "/" ? "index.html" : normalize(path).replace(/^([/\\])+/, "");
    if (relative.startsWith("..")) throw new HttpError(404, "não encontrado");
    try {
      const body = await readFile(join(this.#services.webRoot, relative));
      response.writeHead(200, { "content-type": contentTypes[extname(relative)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    } catch {
      throw new HttpError(404, `não encontrado: ${relative}. Rode "npm run build".`);
    }
  }

  #send(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify(body));
  }
}
