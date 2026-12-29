import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EventRing, catchUp } from "./bridge.ts";
import type { ServerEvent } from "./api.ts";

const meeting = (id: string): ServerEvent => ({ type: "meeting", meetingId: id });

describe("ponte aba ↔ extensão", () => {
  it("guarda só os últimos eventos, numerados", () => {
    const ring = new EventRing(2);
    ring.push(meeting("a"));
    ring.push(meeting("b"));
    ring.push(meeting("c"));
    assert.deepEqual(ring.snapshot().events.map((item) => item.seq), [2, 3]);
  });

  it("primeira leitura pede o estado completo", () => {
    const ring = new EventRing(10);
    ring.setConnected(true);
    ring.push(meeting("a"));
    const first = catchUp(ring.snapshot(), null);
    assert.equal(first.needsResync, true);
    assert.deepEqual(first.cursor, { generation: 1, seq: 1 });
  });

  it("entrega só o que é novo depois do cursor", () => {
    const ring = new EventRing(10);
    ring.setConnected(true);
    ring.push(meeting("a"));
    const { cursor } = catchUp(ring.snapshot(), null);
    ring.push(meeting("b"));
    ring.push(meeting("c"));
    const next = catchUp(ring.snapshot(), cursor);
    assert.equal(next.needsResync, false);
    assert.deepEqual(next.events, [meeting("b"), meeting("c")]);
  });

  it("pede ressincronização quando perdeu eventos ou o daemon reconectou", () => {
    const ring = new EventRing(2);
    ring.setConnected(true);
    ring.push(meeting("a"));
    const { cursor } = catchUp(ring.snapshot(), null);
    ring.push(meeting("b"));
    ring.push(meeting("c"));
    ring.push(meeting("d"));
    assert.equal(catchUp(ring.snapshot(), cursor).needsResync, true);
    ring.setConnected(false);
    ring.setConnected(true);
    assert.equal(catchUp(ring.snapshot(), { generation: 1, seq: 4 }).needsResync, true);
  });
});
