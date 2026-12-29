import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allowedOrigins, guardRequest } from "./http-guard.ts";

const origins = allowedOrigins(47615, "wispr-extension://wispr-assistant");

describe("guardRequest", () => {
  it("aceita a própria UI, a aba do Wispr e clientes locais sem Origin (CLI)", () => {
    assert.equal(guardRequest({ host: "127.0.0.1:47615", origin: "http://127.0.0.1:47615" }, 47615, origins).allowed, true);
    assert.equal(guardRequest({ host: "127.0.0.1:47615", origin: "wispr-extension://wispr-assistant" }, 47615, origins).corsOrigin, "wispr-extension://wispr-assistant");
    assert.equal(guardRequest({ host: "localhost:47615" }, 47615, origins).allowed, true);
  });

  it("bloqueia sites quaisquer abertos no navegador", () => {
    assert.equal(guardRequest({ host: "127.0.0.1:47615", origin: "https://evil.example" }, 47615, origins).allowed, false);
  });

  it("bloqueia DNS rebinding (Host diferente)", () => {
    assert.equal(guardRequest({ host: "evil.example:47615" }, 47615, origins).allowed, false);
  });
});
