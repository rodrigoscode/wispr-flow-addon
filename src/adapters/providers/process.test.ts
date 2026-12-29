import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runProcess } from "./process.ts";

describe("runProcess", () => {
  it("devolve erro em vez de derrubar o processo quando o comando não existe", async () => {
    const result = await runProcess("comando-que-nao-existe-wispr-assistant", ["--version"], 5_000);
    assert.equal(result.code, null);
    assert.match(result.output, /ENOENT/);
  });
});
