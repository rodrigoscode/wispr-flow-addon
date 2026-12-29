import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readAsarFile, readAsarHeader, writeAsarWithFiles } from "./asar.ts";
import { checkWisprContract, contractFiles, type ContractReport } from "./contract.ts";
import { rendererFiles, showExtensionTabWhileRecording } from "./renderer-patches.ts";

export const shimFileName = "wispr-assistant-shim.js";
export const shimConfigFileName = "wispr-assistant-shim.json";
const markerFileName = ".wispr-assistant.json";
const patchRevision = 2;

export function runtimeDirName(appImageSha256: string): string {
  return `${appImageSha256.slice(0, 16)}-r${patchRevision}`;
}

export interface RuntimeLayout {
  readonly appImage: string;
  readonly runtimesDir: string;
  readonly extensionsRoot: string;
  readonly extensionName: string;
  readonly shimBundle: string;
  readonly shimLogFile: string;
}

export interface RuntimeInfo {
  readonly dir: string;
  readonly appImageSha256: string;
  readonly wisprVersion: string;
  readonly compatible: boolean;
  readonly missing: readonly string[];
  readonly liveExtensionTab: boolean;
  readonly preparedAt: string;
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

function extractAppImage(appImage: string, cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(appImage, ["--appimage-extract"], { cwd, stdio: "ignore" });
    child.once("error", reject);
    child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`${appImage} --appimage-extract saiu com ${code ?? "?"}`))));
  });
}

export async function readRuntimeInfo(dir: string): Promise<RuntimeInfo | null> {
  try {
    return JSON.parse(await readFile(join(dir, markerFileName), "utf8")) as RuntimeInfo;
  } catch {
    return null;
  }
}

export function patchedPackageJson(original: Buffer): { readonly content: Buffer; readonly originalMain: string; readonly version: string } {
  const json = JSON.parse(original.toString("utf8")) as Record<string, unknown>;
  const main = json["main"];
  if (typeof main !== "string" || main === "") throw new Error("package.json do Wispr sem campo main");
  if (main === shimFileName) throw new Error("app.asar já está modificado; use o AppImage original");
  const version = typeof json["version"] === "string" ? json["version"] : "desconhecida";
  return { content: Buffer.from(JSON.stringify({ ...json, main: shimFileName }, null, 2)), originalMain: main, version };
}

export async function inspectContract(asarPath: string): Promise<{ readonly report: ContractReport; readonly packageJson: Buffer }> {
  const header = await readAsarHeader(asarPath);
  const read = async (path: string) => (await readAsarFile(asarPath, header, path)).toString("utf8");
  const [main, bootstrap, hub, packageJson] = await Promise.all([read(contractFiles.main), read(contractFiles.bootstrap), read(contractFiles.hub), readAsarFile(asarPath, header, "package.json")]);
  return { report: checkWisprContract({ main, bootstrap, hub }), packageJson };
}

export async function prepareRuntime(layout: RuntimeLayout, appImageSha256?: string): Promise<RuntimeInfo> {
  const sha = appImageSha256 ?? (await sha256File(layout.appImage));
  const dir = join(layout.runtimesDir, runtimeDirName(sha));
  const existing = await readRuntimeInfo(dir);
  if (existing !== null) return existing;

  await mkdir(layout.runtimesDir, { recursive: true });
  const workDir = join(layout.runtimesDir, `.work-${process.pid}-${Date.now()}`);
  await mkdir(workDir);
  try {
    await extractAppImage(layout.appImage, workDir);
    const root = join(workDir, "squashfs-root");
    const asarPath = join(root, "resources", "app.asar");
    const { report, packageJson } = await inspectContract(asarPath);
    const patched = patchedPackageJson(packageJson);
    const header = await readAsarHeader(asarPath);
    const renderers = await Promise.all(Object.values(rendererFiles).map(async (path) => [path, showExtensionTabWhileRecording((await readAsarFile(asarPath, header, path)).toString("utf8"))] as const));
    const liveRenderers = renderers.flatMap(([path, content]) => (content === null ? [] : [[path, Buffer.from(content, "utf8")] as const]));
    const info: RuntimeInfo = { dir, appImageSha256: sha, wisprVersion: patched.version, compatible: report.compatible, missing: report.missing.map((anchor) => `${anchor.file}: ${anchor.needle} (${anchor.why})`), liveExtensionTab: liveRenderers.length === renderers.length, preparedAt: new Date().toISOString() };
    if (report.compatible) {
      const shimConfig = { originalMain: patched.originalMain, extensionsRoot: layout.extensionsRoot, extensionName: layout.extensionName, logFile: layout.shimLogFile };
      await writeAsarWithFiles(asarPath, `${asarPath}.patched`, new Map([
        ["package.json", patched.content],
        [shimFileName, await readFile(layout.shimBundle)],
        [shimConfigFileName, Buffer.from(JSON.stringify(shimConfig, null, 2))],
        ...liveRenderers,
      ]));
      await rename(`${asarPath}.patched`, asarPath);
    }
    await writeFile(join(root, markerFileName), JSON.stringify(info, null, 2));
    await rm(dir, { recursive: true, force: true });
    await rename(root, dir);
    await pruneRuntimes(layout.runtimesDir, dir);
    return info;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

async function pruneRuntimes(runtimesDir: string, keep: string): Promise<void> {
  const entries = await readdir(runtimesDir);
  const dated = await Promise.all(entries.filter((name) => !name.startsWith(".")).map(async (name) => ({ path: join(runtimesDir, name), mtime: (await stat(join(runtimesDir, name))).mtimeMs })));
  const stale = dated.filter((entry) => entry.path !== keep).sort((a, b) => b.mtime - a.mtime).slice(1);
  await Promise.all(stale.map((entry) => rm(entry.path, { recursive: true, force: true })));
}
