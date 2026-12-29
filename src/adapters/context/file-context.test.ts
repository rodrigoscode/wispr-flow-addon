import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { FileContextSource } from "./file-context.ts";

async function project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ctx-"));
  await mkdir(join(root, "docs"));
  await mkdir(join(root, "node_modules"));
  await writeFile(join(root, "docs", "prazo.md"), "O prazo é sexta.");
  await writeFile(join(root, "node_modules", "lib.js"), "ignorar");
  await writeFile(join(root, "logo.png"), Buffer.from([0, 1, 2]));
  await writeFile(join(root, "grande.txt"), "x".repeat(50));
  return root;
}

describe("FileContextSource", () => {
  it("lê pastas recursivamente, ignora dependências e binários e informa a pasta legível", async () => {
    const root = await project();
    const snapshot = await new FileContextSource({ maxFileBytes: 40, maxTotalChars: 10_000, maxDepth: 4, maxFilesPerDir: 50 }).load([root]);
    assert.match(snapshot.text, /docs\/prazo\.md">\nO prazo é sexta\./);
    assert.doesNotMatch(snapshot.text, /ignorar/);
    assert.doesNotMatch(snapshot.text, /logo\.png/);
    assert.deepEqual(snapshot.readableDirs, [root]);
    assert.ok(snapshot.warnings.some((warning) => warning.includes("grande.txt")));
  });

  it("respeita o limite total e avisa caminhos inexistentes sem falhar", async () => {
    const root = await project();
    const snapshot = await new FileContextSource({ maxFileBytes: 1_000, maxTotalChars: 5, maxDepth: 4, maxFilesPerDir: 50 }).load([join(root, "docs", "prazo.md"), "/nao/existe"]);
    assert.match(snapshot.text, /O pra\n/);
    assert.equal(snapshot.warnings.length, 2);
  });
});
