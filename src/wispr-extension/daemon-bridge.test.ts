import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBridgeRequest } from "./daemon-bridge.ts";

describe("parseBridgeRequest", () => {
  it("aceita só chamadas à API do daemon", () => {
    assert.deepEqual(parseBridgeRequest({ method: "POST", path: "/api/ask", body: { text: "oi" } }), { method: "POST", path: "/api/ask", body: { text: "oi" } });
    assert.throws(() => parseBridgeRequest({ method: "GET", path: "/../etc/passwd" }), /caminho/);
    assert.throws(() => parseBridgeRequest({ method: "PATCH", path: "/api/config" }), /método/);
    assert.throws(() => parseBridgeRequest("x"), /inválida/);
  });
});
