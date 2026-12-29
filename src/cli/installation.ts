import { spawn } from "node:child_process";
import { cp, mkdir, readFile, readdir, readlink, rm, stat, writeFile, chmod } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { appDirs } from "../adapters/config/app-dirs.ts";
import { readJsonFile, writeJsonFileAtomic } from "../adapters/config/json-file.ts";
import { wisprPaths } from "../adapters/wispr/paths.ts";
import { extensionName } from "../shared/api.ts";
import { restoreDesktopEntry, rewriteDesktopEntry, systemdUnits } from "../integration/desktop.ts";
import { prepareRuntime, runtimeDirName, sha256File, type RuntimeInfo, type RuntimeLayout } from "../integration/runtime.ts";

export interface InstallPaths {
  readonly repoRoot: string;
  readonly node: string;
  readonly launcher: string;
  readonly runtimesDir: string;
  readonly extensionsRoot: string;
  readonly shimLog: string;
  readonly installState: string;
  readonly fingerprintCache: string;
  readonly backupsDir: string;
  readonly appImage: string;
  readonly desktopFiles: readonly string[];
  readonly systemdDir: string;
  readonly distExtension: string;
  readonly distShim: string;
}

export function installPaths(): InstallPaths {
  const home = homedir();
  const dirs = appDirs();
  const wispr = wisprPaths();
  const repoRoot = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
  const configHome = process.env["XDG_CONFIG_HOME"] ?? join(home, ".config");
  const dataHome = process.env["XDG_DATA_HOME"] ?? join(home, ".local", "share");
  return {
    repoRoot,
    node: process.execPath,
    launcher: join(home, ".local", "bin", "wispr-assistant"),
    runtimesDir: join(dirs.data, "runtimes"),
    extensionsRoot: join(dirs.data, "extensions"),
    shimLog: join(dirs.state, "shim.log"),
    installState: join(dirs.state, "install.json"),
    fingerprintCache: join(dirs.state, "appimage-fingerprint.json"),
    backupsDir: join(dirs.data, "backups"),
    appImage: wispr.appImage,
    desktopFiles: [join(dataHome, "applications", "ai.wispr.Flow.desktop"), join(configHome, "autostart", "ai.wispr.Flow.desktop")],
    systemdDir: join(configHome, "systemd", "user"),
    distExtension: join(repoRoot, "dist", "wispr-extension", extensionName),
    distShim: join(repoRoot, "dist", "shim", "wispr-assistant-shim.js"),
  };
}

function runtimeLayout(paths: InstallPaths): RuntimeLayout {
  return { appImage: paths.appImage, runtimesDir: paths.runtimesDir, extensionsRoot: paths.extensionsRoot, extensionName, shimBundle: paths.distShim, shimLogFile: paths.shimLog };
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false);
}

export async function appImageSha(paths: InstallPaths): Promise<string> {
  const info = await stat(paths.appImage);
  const cached = await readJsonFile(paths.fingerprintCache).catch(() => undefined) as { size?: number; mtimeMs?: number; sha256?: string } | undefined;
  if (cached?.size === info.size && cached.mtimeMs === info.mtimeMs && typeof cached.sha256 === "string") return cached.sha256;
  const sha256 = await sha256File(paths.appImage);
  await writeJsonFileAtomic(paths.fingerprintCache, { size: info.size, mtimeMs: info.mtimeMs, sha256 }, 0o644);
  return sha256;
}

export async function isInstalled(paths: InstallPaths): Promise<boolean> {
  const state = await readJsonFile(paths.installState).catch(() => undefined) as { installed?: boolean } | undefined;
  return state?.installed === true;
}

async function sameTree(left: string, right: string): Promise<boolean> {
  if (!(await exists(right))) return false;
  const [leftFiles, rightFiles] = await Promise.all([readdir(left, { recursive: true }), readdir(right, { recursive: true })]);
  if (leftFiles.length !== rightFiles.length) return false;
  for (const name of leftFiles) {
    const leftPath = join(left, name);
    if ((await stat(leftPath)).isDirectory()) continue;
    const rightPath = join(right, name);
    if (!(await exists(rightPath))) return false;
    const [a, b] = await Promise.all([readFile(leftPath), readFile(rightPath)]);
    if (!a.equals(b)) return false;
  }
  return true;
}

async function syncExtension(paths: InstallPaths): Promise<boolean> {
  if (!(await exists(join(paths.distExtension, "dist", "index.js"))) || !(await exists(paths.distShim))) {
    throw new Error(`Build não encontrado em ${join(paths.repoRoot, "dist")}. Rode: npm run build`);
  }
  const target = join(paths.extensionsRoot, extensionName);
  if (await sameTree(paths.distExtension, target)) return false;
  await mkdir(paths.extensionsRoot, { recursive: true });
  await rm(target, { recursive: true, force: true });
  await cp(paths.distExtension, target, { recursive: true });
  return true;
}

async function rewriteDesktopFiles(paths: InstallPaths): Promise<readonly string[]> {
  const changed: string[] = [];
  for (const file of paths.desktopFiles) {
    if (!(await exists(file))) continue;
    const original = await readFile(file, "utf8");
    const result = rewriteDesktopEntry(original, paths.appImage, paths.launcher);
    if (!result.changed) continue;
    await mkdir(paths.backupsDir, { recursive: true });
    await writeFile(join(paths.backupsDir, `${file.replaceAll("/", "_")}.${Date.now()}`), original);
    await writeFile(file, result.content);
    changed.push(file);
  }
  return changed;
}

export interface RunningWispr {
  readonly pid: number;
  readonly patched: boolean;
}

export async function runningWispr(paths: InstallPaths): Promise<readonly RunningWispr[]> {
  const found: RunningWispr[] = [];
  for (const entry of await readdir("/proc").catch(() => [])) {
    if (!/^\d+$/.test(entry)) continue;
    const exe = await readlink(`/proc/${entry}/exe`).catch(() => "");
    if (!exe.endsWith("/Wispr Flow")) continue;
    found.push({ pid: Number(entry), patched: exe.startsWith(paths.runtimesDir) });
  }
  return found;
}

function notify(title: string, body: string): void {
  const child = spawn("notify-send", ["-a", "Wispr Assistant", title, body], { stdio: "ignore", detached: true });
  child.on("error", () => undefined);
  child.unref();
}

export interface IntegrateResult {
  readonly runtime: RuntimeInfo;
  readonly desktopFilesChanged: readonly string[];
}

export async function integrate(paths: InstallPaths): Promise<IntegrateResult> {
  const extensionUpdated = await syncExtension(paths);
  const sha = await appImageSha(paths);
  const before = await exists(join(paths.runtimesDir, runtimeDirName(sha)));
  const runtime = await prepareRuntime(runtimeLayout(paths), sha);
  const desktopFilesChanged = (await isInstalled(paths)) ? await rewriteDesktopFiles(paths) : [];
  if (!before) {
    const unpatched = (await runningWispr(paths)).some((process) => !process.patched);
    if (!runtime.compatible) notify("Wispr Flow mudou", `A versão ${runtime.wisprVersion} não tem a API de extensões esperada. A aba Assistente fica desligada; rode "wispr-assistant doctor".`);
    else if (unpatched) notify("Wispr Flow atualizado", `Integração pronta para a versão ${runtime.wisprVersion}. Reabra o Wispr Flow para ver a aba Assistente.`);
  } else if (extensionUpdated && (await runningWispr(paths)).some((process) => process.patched)) {
    notify("Assistente atualizado", "O Wispr Flow guarda a aba antiga em cache: reabra o Wispr Flow para carregar a nova versão.");
  }
  return { runtime, desktopFilesChanged };
}

export async function launch(paths: InstallPaths, args: readonly string[]): Promise<"patched" | "original"> {
  let mode: "patched" | "original" = "original";
  let program = paths.appImage;
  let env: NodeJS.ProcessEnv = process.env;
  try {
    await syncExtension(paths);
    const runtime = await prepareRuntime(runtimeLayout(paths), await appImageSha(paths));
    if (runtime.compatible) {
      program = join(runtime.dir, "AppRun");
      env = { ...process.env, APPIMAGE: paths.appImage, APPDIR: runtime.dir };
      mode = "patched";
    }
  } catch (error) {
    await mkdir(dirname(paths.shimLog), { recursive: true });
    await writeFile(paths.shimLog, `${new Date().toISOString()} launch: usando o AppImage original: ${error instanceof Error ? error.message : String(error)}\n`, { flag: "a" });
  }
  const child = spawn(program, args, { env, detached: true, stdio: "ignore" });
  child.unref();
  return mode;
}

async function systemctl(args: readonly string[]): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn("systemctl", ["--user", ...args], { stdio: "inherit" });
    child.once("error", () => resolve(null));
    child.once("close", resolve);
  });
}

export async function install(paths: InstallPaths): Promise<IntegrateResult> {
  await mkdir(dirname(paths.launcher), { recursive: true });
  await writeFile(paths.launcher, `#!/bin/sh\nexec "${paths.node}" "${join(paths.repoRoot, "src", "cli", "main.ts")}" "$@"\n`);
  await chmod(paths.launcher, 0o755);
  await writeJsonFileAtomic(paths.installState, { installed: true, installedAt: new Date().toISOString(), repoRoot: paths.repoRoot }, 0o644);
  const result = await integrate(paths);
  await mkdir(paths.systemdDir, { recursive: true });
  for (const [name, content] of Object.entries(systemdUnits(paths.launcher, [paths.appImage, ...paths.desktopFiles.map((file) => dirname(file))]))) {
    await writeFile(join(paths.systemdDir, name), content);
  }
  await systemctl(["daemon-reload"]);
  await systemctl(["enable", "--now", "wispr-assistant.service", "wispr-assistant-integrate.path"]);
  return result;
}

export async function uninstall(paths: InstallPaths): Promise<void> {
  await systemctl(["disable", "--now", "wispr-assistant.service", "wispr-assistant-integrate.path"]);
  for (const name of Object.keys(systemdUnits(paths.launcher, []))) await rm(join(paths.systemdDir, name), { force: true });
  await systemctl(["daemon-reload"]);
  for (const file of paths.desktopFiles) {
    if (!(await exists(file))) continue;
    await writeFile(file, restoreDesktopEntry(await readFile(file, "utf8"), paths.appImage, paths.launcher));
  }
  const customPaths = join(wisprPaths().extensionsDir, "custom-paths.json");
  const list = await readJsonFile(customPaths).catch(() => undefined);
  if (Array.isArray(list)) await writeJsonFileAtomic(customPaths, list.filter((entry: unknown) => entry !== paths.extensionsRoot), 0o644);
  await writeJsonFileAtomic(paths.installState, { installed: false, uninstalledAt: new Date().toISOString() }, 0o644);
}
