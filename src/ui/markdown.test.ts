import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBlocks, parseInline } from "./markdown.ts";

describe("markdown das respostas", () => {
  it("reconhece negrito e código, mantendo o resto como texto (sem HTML)", () => {
    assert.deepEqual(parseInline("**Prazo:** 14/02 e `deploy.sh` <b>x</b>"), [
      { kind: "bold", text: "Prazo:" },
      { kind: "text", text: " 14/02 e " },
      { kind: "code", text: "deploy.sh" },
      { kind: "text", text: " <b>x</b>" },
    ]);
  });

  it("separa tópicos, listas numeradas e parágrafos", () => {
    assert.deepEqual(parseBlocks("Resumo\n- um\n* dois\n\n1. três").map((block) => block.kind), ["paragraph", "bullet", "bullet", "numbered"]);
  });
});
