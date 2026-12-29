import type { ServerEvent } from "./api.ts";

export const bridgeQueryName = "http";
export const bridgeValueName = "events";

export interface BridgeHttpRequest {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly path: string;
  readonly body?: unknown;
}

export interface BridgeHttpResponse {
  readonly status: number;
  readonly body: unknown;
}

export interface SequencedEvent {
  readonly seq: number;
  readonly event: ServerEvent;
}

export interface BridgeEvents {
  readonly connected: boolean;
  readonly generation: number;
  readonly events: readonly SequencedEvent[];
}

export class EventRing {
  readonly #capacity: number;
  readonly #events: SequencedEvent[] = [];
  #seq = 0;
  #connected = false;
  #generation = 0;

  constructor(capacity: number) {
    this.#capacity = capacity;
  }

  push(event: ServerEvent): void {
    this.#events.push({ seq: ++this.#seq, event });
    if (this.#events.length > this.#capacity) this.#events.splice(0, this.#events.length - this.#capacity);
  }

  setConnected(connected: boolean): boolean {
    if (connected === this.#connected) return false;
    this.#connected = connected;
    if (connected) this.#generation++;
    return true;
  }

  snapshot(): BridgeEvents {
    return { connected: this.#connected, generation: this.#generation, events: [...this.#events] };
  }
}

export interface Cursor {
  readonly generation: number;
  readonly seq: number;
}

export interface Catchup {
  readonly events: readonly ServerEvent[];
  readonly needsResync: boolean;
  readonly cursor: Cursor;
}

export function catchUp(value: BridgeEvents, cursor: Cursor | null): Catchup {
  const last = value.events.at(-1)?.seq ?? cursor?.seq ?? 0;
  const next: Cursor = { generation: value.generation, seq: last };
  if (cursor === null || cursor.generation !== value.generation) return { events: [], needsResync: true, cursor: next };
  const first = value.events[0]?.seq;
  if (first !== undefined && first > cursor.seq + 1) return { events: [], needsResync: true, cursor: next };
  return { events: value.events.filter((item) => item.seq > cursor.seq).map((item) => item.event), needsResync: false, cursor: next };
}
