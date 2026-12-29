import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readAsarFile, readAsarHeader, writeAsarWithFiles, type AsarDirEntry } from "./asar.ts";

async function buildAsar(path: string, files: Record<string, string>): Promise<void> {
  const root: AsarDirEntry = { files: {} };
  const chunks: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const content = Buffer.from(text);
    root.files[name] = { size: content.length, offset: String(offset) };
    chunks.push(content);
    offset += content.length;
  }
  const json = Buffer.from(JSON.stringify(root));
  const padded = Math.ceil(json.length / 4) * 4;
  const pickle = Buffer.alloc(8 + padded);
  pickle.writeUInt32LE(4 + padded, 0);
  pickle.writeUInt32LE(json.length, 4);
  json.copy(pickle, 8);
  const size = Buffer.alloc(8);
  size.writeUInt32LE(4, 0);
  size.writeUInt32LE(pickle.length, 4);
  await writeFile(path, Buffer.concat([size, pickle, ...chunks]));
}

describe("asar", () => {
  it("substitui e adiciona arquivos preservando o resto", async () => {
    const dir = await mkdtemp(join(tmpdir(), "asar-"));
    const source = join(dir, "app.asar");
    const destination = join(dir, "patched.asar");
    await buildAsar(source, { "package.json": '{"main":".webpack/main"}', "index.js": "console.log(1)" });
    await writeAsarWithFiles(source, destination, new Map([
      ["package.json", Buffer.from('{"main":"wispr-assistant-shim.js"}')],
      ["wispr-assistant-shim.js", Buffer.from("require('./index.js')")],
      ["nested/dir/a.txt", Buffer.from("ok")],
    ]));
    const header = await readAsarHeader(destination);
    assert.equal((await readAsarFile(destination, header, "package.json")).toString(), '{"main":"wispr-assistant-shim.js"}');
    assert.equal((await readAsarFile(destination, header, "index.js")).toString(), "console.log(1)");
    assert.equal((await readAsarFile(destination, header, "wispr-assistant-shim.js")).toString(), "require('./index.js')");
    assert.equal((await readAsarFile(destination, header, "nested/dir/a.txt")).toString(), "ok");
  });
});
