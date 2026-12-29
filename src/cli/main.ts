#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { appDirs } from "../adapters/config/app-dirs.ts";
import { ConfigStore } from "../adapters/config/config-store.ts";
import { readServerSentEvents } from "../shared/sse.ts";
import { ProviderRegistry, providerDescriptors } from "../adapters/providers/registry.ts";
import { openSecretStore } from "../adapters/secrets/secret-store.ts";
import { findLatestMeeting } from "../adapters/wispr/meeting-watcher.ts";
import { parseLiveTranscript, supportedSchemaVersions } from "../adapters/wispr/live-transcript.ts";
import { wisprPaths } from "../adapters/wispr/paths.ts";
import { isProviderId, providerIds } from "../core/ports.ts";
import { startDaemon } from "../daemon/main.ts";
import type { AskResponse, ServerEvent, StateResponse } from "../shared/api.ts";
import { appImageSha, install, installPaths, integrate, isInstalled, launch, runningWispr, uninstall } from "./installation.ts";
import { readRuntimeInfo, runtimeDirName } from "../integration/runtime.ts";
import { join } from "node:path";

const usage = `wispr-assistant <comando>

  install              integra ao Wispr Flow (aba "Assistente" no notetaker e página "Assistente IA" no menu lateral), instala o daemon e o observador de atualizações
  uninstall            desfaz a integração
  integrate [--quiet]  reaplica a integração (rodado automaticamente quando o Wispr atualiza)
  launch [args]        abre o Wispr Flow com a aba Assistente (cai no AppImage original se algo falhar)
  doctor               diagnostica integração, transcrição, daemon e provedores
  daemon               roda o motor do assistente (normalmente via systemd)
  window               abre o assistente numa janela própria (opcional)
  ask "<pergunta>"     pergunta pelo terminal usando a reunião atual como contexto
  providers            lista provedores e status de login
  login <provedor>     faz login (CLI) ou cadastra a chave (API) — ${providerIds.join(", ")}
  logout <provedor>    remove a chave cadastrada de um provedor de API`;

async function daemonUrl(): Promise<string> {
  const config = await ConfigStore.open(appDirs().config);
  return `http://127.0.0.1:${config.current.port}`;
}

async function fetchState(): Promise<StateResponse | null> {
  try {
    const response = await fetch(`${await daemonUrl()}/api/state`);
    return response.ok ? ((await response.json()) as StateResponse) : null;
  } catch {
    return null;
  }
}

async function commandAsk(text: string): Promise<void> {
  const base = await daemonUrl();
  const events = await fetch(`${base}/api/events`).catch(() => null);
  if (events?.body == null) throw new Error("Daemon desligado. Rode: wispr-assistant daemon (ou systemctl --user start wispr-assistant)");
  const response = await fetch(`${base}/api/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
  const { question } = (await response.json()) as AskResponse;
  let printed = 0;
  for await (const message of readServerSentEvents(events.body)) {
    const event = JSON.parse(message.data) as ServerEvent;
    if (event.type !== "answer" || event.answer.questionId !== question.id) continue;
    process.stdout.write(event.answer.text.slice(printed));
    printed = event.answer.text.length;
    if (event.answer.status === "streaming") continue;
    process.stdout.write("\n");
    if (event.answer.error !== null) console.error(`erro: ${event.answer.error}`);
    process.exit(event.answer.status === "done" ? 0 : 1);
  }
}

async function commandLogin(id: string): Promise<void> {
  if (!isProviderId(id)) throw new Error(`Provedor desconhecido. Use um de: ${providerIds.join(", ")}`);
  const descriptor = providerDescriptors[id];
  const config = await ConfigStore.open(appDirs().config);
  if (descriptor.kind === "cli") {
    const command = config.current.providers[id].command;
    const code = await new Promise<number | null>((resolve) => {
      const child = spawn(command, [...(descriptor.loginArgs ?? [])], { stdio: "inherit" });
      child.once("error", () => resolve(null));
      child.once("close", resolve);
    });
    if (code === null) throw new Error(`"${command}" não encontrado. Instale o CLI ou ajuste o comando em Configurações.`);
    return;
  }
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  const key = (await reader.question(`Chave para ${descriptor.label}: `)).trim();
  reader.close();
  if (key === "") throw new Error("Nenhuma chave informada.");
  const secrets = await openSecretStore(appDirs().config);
  await secrets.set(id, key);
  console.log(`Chave salva (${secrets.kind === "keyring" ? "keyring do sistema" : "arquivo 0600"}).`);
}

async function commandProviders(): Promise<void> {
  const config = await ConfigStore.open(appDirs().config);
  const registry = new ProviderRegistry(await openSecretStore(appDirs().config));
  for (const id of providerIds) {
    const status = await registry.status(config.current, id);
    const active = id === config.current.provider ? "*" : " ";
    console.log(`${active} ${status.ready ? "✓" : "✗"} ${id.padEnd(14)} ${status.detail}${status.ready || status.loginCommand === null ? "" : `  → ${status.loginCommand}`}`);
  }
}

async function commandDoctor(): Promise<boolean> {
  const paths = installPaths();
  const results: { ok: boolean; label: string; detail: string }[] = [];
  const check = (ok: boolean, label: string, detail: string) => results.push({ ok, label, detail });

  check(Number(process.versions.node.split(".")[0]) >= 24, "Node", process.versions.node);
  const appImage = await readFile(paths.appImage).then(() => true, () => false);
  check(appImage, "AppImage do Wispr", paths.appImage);
  if (appImage) {
    const runtime = await readRuntimeInfo(join(paths.runtimesDir, runtimeDirName(await appImageSha(paths))));
    if (runtime === null) check(false, "Runtime integrado", 'ainda não preparado; rode "wispr-assistant integrate"');
    else {
      check(runtime.compatible, `Contrato da API de extensões (Wispr ${runtime.wisprVersion})`, runtime.compatible ? "todas as âncoras presentes" : `faltando: ${runtime.missing.join("; ")}`);
      check(runtime.liveExtensionTab, "Aba Assistente durante a gravação", runtime.liveExtensionTab ? "liberada" : "o Wispr mudou o código da aba: ela só aparece depois que a reunião termina (use a página Assistente IA)");
    }
  }
  check(await isInstalled(paths), "Instalado (atalhos + systemd)", paths.installState);
  const processes = await runningWispr(paths);
  check(processes.length === 0 || processes.some((process) => process.patched), "Wispr em execução", processes.length === 0 ? "fechado" : processes.some((process) => process.patched) ? "rodando com a integração" : "rodando SEM a integração: feche e abra pelo atalho");
  const shimLog = await readFile(paths.shimLog, "utf8").catch(() => "");
  const lastShim = shimLog.trim().split("\n").at(-1) ?? "";
  check(shimLog === "" || !/falhou/.test(lastShim), "Shim dentro do Wispr", lastShim === "" ? "sem registros ainda" : lastShim);
  const latest = await findLatestMeeting(wisprPaths().meetingsDir);
  if (latest === null) check(false, "Transcrição ao vivo", `nenhum live.ndjson em ${wisprPaths().meetingsDir}`);
  else {
    const parsed = parseLiveTranscript(latest.meetingId, await readFile(latest.path, "utf8"));
    const supported = parsed.schemaVersion !== null && supportedSchemaVersions.includes(parsed.schemaVersion);
    check(supported, "Formato do live.ndjson", `v${parsed.schemaVersion ?? "?"}, ${parsed.utterances.length} falas, ${parsed.skippedLines} linhas ignoradas (reunião ${latest.meetingId})`);
  }
  const state = await fetchState();
  check(state !== null, "Daemon", state === null ? "desligado" : `v${state.version} em ${await daemonUrl()}`);
  if (state !== null) {
    const seen = state.source.wisprExtensionSeenAtMs;
    check(seen !== null, "Aba no Wispr conectada ao daemon", seen === null ? "a extensão ainda não falou com o daemon" : `último contato ${new Date(seen).toLocaleTimeString()}`);
  }
  for (const line of results) console.log(`${line.ok ? "✓" : "✗"} ${line.label}: ${line.detail}`);
  console.log("");
  await commandProviders();
  return results.every((line) => line.ok);
}

function openWindow(url: string): void {
  const candidates: readonly (readonly [string, readonly string[]])[] = [
    ["google-chrome-stable", [`--app=${url}`]],
    ["chromium", [`--app=${url}`]],
    ["xdg-open", [url]],
  ];
  const tryNext = (index: number) => {
    const candidate = candidates[index];
    if (candidate === undefined) return;
    const child = spawn(candidate[0], candidate[1], { detached: true, stdio: "ignore" });
    child.once("error", () => tryNext(index + 1));
    child.unref();
  };
  tryNext(0);
}

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;
  const paths = installPaths();
  switch (command) {
    case "daemon": {
      const daemon = await startDaemon();
      const stop = () => void daemon.stop().then(() => process.exit(0));
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      return;
    }
    case "install": {
      const result = await install(paths);
      console.log(`Integrado ao Wispr Flow ${result.runtime.wisprVersion}: ${result.runtime.compatible ? "aba Assistente habilitada" : "API de extensões incompatível; só a janela vai funcionar"}.`);
      console.log(`Atalhos atualizados: ${result.desktopFilesChanged.join(", ") || "nenhum (já estavam)"}.`);
      console.log("Feche o Wispr Flow e abra pelo menu de aplicativos para carregar a aba.");
      return;
    }
    case "uninstall":
      await uninstall(paths);
      console.log("Integração removida. Reabra o Wispr Flow.");
      return;
    case "integrate": {
      const result = await integrate(paths);
      if (!rest.includes("--quiet")) console.log(`Runtime ${result.runtime.dir} (Wispr ${result.runtime.wisprVersion}, ${result.runtime.compatible ? "compatível" : `incompatível: ${result.runtime.missing.join("; ")}`}).`);
      return;
    }
    case "launch":
      await launch(paths, rest);
      return;
    case "doctor":
      process.exitCode = (await commandDoctor()) ? 0 : 1;
      return;
    case "window":
      openWindow(await daemonUrl());
      return;
    case "ask":
      if (rest.join(" ").trim() === "") throw new Error('Uso: wispr-assistant ask "sua pergunta"');
      await commandAsk(rest.join(" "));
      return;
    case "providers":
      await commandProviders();
      return;
    case "login":
      await commandLogin(rest[0] ?? "");
      return;
    case "logout": {
      const id = rest[0] ?? "";
      if (!isProviderId(id)) throw new Error(`Use um de: ${providerIds.join(", ")}`);
      await (await openSecretStore(appDirs().config)).delete(id);
      console.log("Chave removida.");
      return;
    }
    default:
      console.log(usage);
      process.exitCode = command === undefined || command === "help" || command === "--help" ? 0 : 1;
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
