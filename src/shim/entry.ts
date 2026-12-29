import { app, net } from "electron";
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { enableFlagInDiskCache, withCustomPath, withExtensionEnabledByDefault, wrapFetchForFlags } from "./patches.ts";

interface ShimConfig {
  readonly originalMain: string;
  readonly extensionsRoot: string;
  readonly extensionName: string;
  readonly logFile: string;
}

const config = JSON.parse(readFileSync(join(__dirname, "wispr-assistant-shim.json"), "utf8")) as ShimConfig;

function log(message: string): void {
  try {
    mkdirSync(dirname(config.logFile), { recursive: true });
    appendFileSync(config.logFile, `${new Date().toISOString()} ${message}\n`);
  } catch {
    return;
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch {
    return undefined;
  }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.wispr-assistant.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2));
  renameSync(temporary, path);
}

function step(name: string, run: () => void): void {
  try {
    run();
  } catch (error) {
    log(`${name} falhou: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  }
}

step("prepare", () => {
  const userData = app.getPath("userData");
  const extensionsDir = join(userData, "extensions");
  const customPaths = join(extensionsDir, "custom-paths.json");
  const paths = withCustomPath(readJson(customPaths), config.extensionsRoot);
  if (paths.changed) writeJson(customPaths, paths.value);
  const stateFile = join(extensionsDir, "extensions-state.json");
  const state = withExtensionEnabledByDefault(readJson(stateFile), config.extensionName);
  if (state.changed) writeJson(stateFile, state.value);
  const cacheFile = join(userData, "feature-flags-cache.json");
  const cache = readJson(cacheFile);
  if (enableFlagInDiskCache(cache)) writeJson(cacheFile, cache);
  log(`prepare ok (customPath ${paths.changed ? "adicionado" : "já existia"}, userData ${userData})`);
});

step("fetch", () => {
  let reported = false;
  const onPatched = () => {
    if (!reported) log("flag extension-system ligada na resposta do PostHog");
    reported = true;
  };
  globalThis.fetch = wrapFetchForFlags(globalThis.fetch.bind(globalThis), onPatched);
  if (net?.fetch !== undefined) net.fetch = wrapFetchForFlags(net.fetch.bind(net), onPatched);
});

createRequire(__filename)(join(__dirname, config.originalMain));
