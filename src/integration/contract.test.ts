import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkWisprContract, wisprContract } from "./contract.ts";

function sourcesWith(drop: string | null): Record<"main" | "bootstrap" | "hub", string> {
  const sources = { main: "", bootstrap: "", hub: "" };
  for (const anchor of wisprContract) if (anchor.needle !== drop) sources[anchor.file] += ` ${anchor.needle}`;
  return sources;
}

describe("checkWisprContract", () => {
  it("é compatível quando todas as âncoras existem", () => {
    assert.deepEqual(checkWisprContract(sourcesWith(null)), { compatible: true, missing: [] });
  });

  it("aponta exatamente o que sumiu numa versão nova do Wispr", () => {
    const report = checkWisprContract(sourcesWith("registerNotepadTab"));
    assert.equal(report.compatible, false);
    assert.deepEqual(report.missing.map((anchor) => anchor.file), ["main", "bootstrap"]);
  });
});
