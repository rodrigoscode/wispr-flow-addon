import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { patchedPackageJson, shimFileName } from "./runtime.ts";

describe("patchedPackageJson", () => {
  it("troca o main pelo shim e guarda o main original", () => {
    const result = patchedPackageJson(Buffer.from(JSON.stringify({ name: "wispr-flow", version: "1.6.1959", main: ".webpack/main" })));
    assert.equal(result.originalMain, ".webpack/main");
    assert.equal(result.version, "1.6.1959");
    assert.equal((JSON.parse(result.content.toString()) as { main: string }).main, shimFileName);
  });

  it("recusa aplicar duas vezes", () => {
    assert.throws(() => patchedPackageJson(Buffer.from(JSON.stringify({ main: shimFileName }))), /já está modificado/);
  });
});
