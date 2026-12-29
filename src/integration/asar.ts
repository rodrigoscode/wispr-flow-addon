import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { open } from "node:fs/promises";
import { pipeline } from "node:stream/promises";

export interface AsarFileEntry {
  size: number;
  offset?: string;
  unpacked?: boolean;
  executable?: boolean;
  integrity?: { algorithm: "SHA256"; hash: string; blockSize: number; blocks: string[] };
}

export interface AsarDirEntry {
  files: Record<string, AsarEntry>;
}

export type AsarEntry = AsarFileEntry | AsarDirEntry | { link: string };

export interface AsarHeader {
  readonly root: AsarDirEntry;
  readonly dataOffset: number;
}

const blockSize = 4 * 1024 * 1024;

function isDir(entry: AsarEntry | undefined): entry is AsarDirEntry {
  return entry !== undefined && "files" in entry;
}

export async function readAsarHeader(path: string): Promise<AsarHeader> {
  const handle = await open(path, "r");
  try {
    const prefix = Buffer.alloc(16);
    await handle.read(prefix, 0, 16, 0);
    const headerPickleSize = prefix.readUInt32LE(4);
    const jsonLength = prefix.readUInt32LE(12);
    const json = Buffer.alloc(jsonLength);
    await handle.read(json, 0, jsonLength, 16);
    const root = JSON.parse(json.toString("utf8")) as AsarDirEntry;
    return { root, dataOffset: 8 + headerPickleSize };
  } finally {
    await handle.close();
  }
}

export function findEntry(root: AsarDirEntry, path: string): AsarEntry | undefined {
  let current: AsarEntry | undefined = root;
  for (const part of path.split("/").filter((segment) => segment !== "")) {
    if (!isDir(current)) return undefined;
    current = current.files[part];
  }
  return current;
}

export async function readAsarFile(path: string, header: AsarHeader, filePath: string): Promise<Buffer> {
  const entry = findEntry(header.root, filePath);
  if (entry === undefined || isDir(entry) || "link" in entry || entry.offset === undefined || entry.unpacked === true) throw new Error(`${filePath} não está empacotado no asar`);
  const handle = await open(path, "r");
  try {
    const buffer = Buffer.alloc(entry.size);
    await handle.read(buffer, 0, entry.size, header.dataOffset + Number(entry.offset));
    return buffer;
  } finally {
    await handle.close();
  }
}

function integrityOf(content: Buffer): NonNullable<AsarFileEntry["integrity"]> {
  const blocks: string[] = [];
  for (let start = 0; start < Math.max(content.length, 1); start += blockSize) blocks.push(createHash("sha256").update(content.subarray(start, start + blockSize)).digest("hex"));
  return { algorithm: "SHA256", hash: createHash("sha256").update(content).digest("hex"), blockSize, blocks };
}

function encodeHeader(root: AsarDirEntry): Buffer {
  const json = Buffer.from(JSON.stringify(root), "utf8");
  const padded = Math.ceil(json.length / 4) * 4;
  const headerPickle = Buffer.alloc(8 + padded);
  headerPickle.writeUInt32LE(4 + padded, 0);
  headerPickle.writeUInt32LE(json.length, 4);
  json.copy(headerPickle, 8);
  const sizePickle = Buffer.alloc(8);
  sizePickle.writeUInt32LE(4, 0);
  sizePickle.writeUInt32LE(headerPickle.length, 4);
  return Buffer.concat([sizePickle, headerPickle]);
}

function dataLength(root: AsarDirEntry): number {
  let end = 0;
  const visit = (dir: AsarDirEntry) => {
    for (const entry of Object.values(dir.files)) {
      if (isDir(entry)) visit(entry);
      else if (!("link" in entry) && entry.offset !== undefined && entry.unpacked !== true) end = Math.max(end, Number(entry.offset) + entry.size);
    }
  };
  visit(root);
  return end;
}

export async function writeAsarWithFiles(source: string, destination: string, files: ReadonlyMap<string, Buffer>): Promise<void> {
  const header = await readAsarHeader(source);
  const root = structuredClone(header.root);
  let offset = dataLength(root);
  const appended: Buffer[] = [];
  for (const [path, content] of files) {
    const parts = path.split("/").filter((segment) => segment !== "");
    const name = parts.pop();
    if (name === undefined) throw new Error(`caminho inválido no asar: ${path}`);
    let dir = root;
    for (const part of parts) {
      const next = dir.files[part] ?? { files: {} };
      if (!isDir(next)) throw new Error(`${part} não é pasta no asar`);
      dir.files[part] = next;
      dir = next;
    }
    dir.files[name] = { size: content.length, offset: String(offset), integrity: integrityOf(content) };
    appended.push(content);
    offset += content.length;
  }
  const out = createWriteStream(destination);
  out.write(encodeHeader(root));
  await pipeline(createReadStream(source, { start: header.dataOffset }), out, { end: false });
  for (const content of appended) out.write(content);
  await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => (error ? reject(error) : resolve())));
}
