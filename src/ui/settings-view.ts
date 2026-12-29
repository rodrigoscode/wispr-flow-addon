import type { AssistantConfig } from "../core/config.ts";
import { providerIds, type ProviderId } from "../core/ports.ts";
import type { SpeakerSource } from "../core/transcript.ts";
import type { ProviderStatus } from "../shared/api.ts";
import type { ApiClient } from "./api-client.ts";
import { h } from "./dom.ts";

function labeled(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h("label", { className: "field" }, h("span", { className: "field-label" }, label), control, hint === undefined ? null : h("small", {}, hint));
}

function input(value: string, attrs: Readonly<Record<string, string>> = {}): HTMLInputElement {
  const element = h("input", { attrs });
  element.value = value;
  return element;
}

function textarea(value: string, rows: number): HTMLTextAreaElement {
  const element = h("textarea", { attrs: { rows: String(rows) } });
  element.value = value;
  return element;
}

export function renderSettings(root: HTMLElement, config: AssistantConfig, api: ApiClient, onSaved: (config: AssistantConfig) => void): void {
  const provider = h("select");
  for (const id of providerIds) provider.append(h("option", { attrs: { value: id } }, id));
  provider.value = config.provider;

  const statusBox = h("div", { className: "provider-status" }, "Verificando provedores…");
  const model = input("");
  const command = input("");
  const baseUrl = input("");
  const secret = input("", { type: "password", placeholder: "cole a chave e clique em Salvar chave", autocomplete: "off" });
  const draft: Record<ProviderId, { model: string; command: string; baseUrl: string }> = Object.fromEntries(providerIds.map((id) => [id, { ...config.providers[id] }])) as Record<ProviderId, { model: string; command: string; baseUrl: string }>;
  let statuses: readonly ProviderStatus[] = [];
  let shown: ProviderId = config.provider;

  const apiOnly = h("div", {}, labeled("URL base", baseUrl, "Para OpenRouter use https://openrouter.ai/api/v1; para Ollama, http://127.0.0.1:11434/v1."), h("div", { className: "row" }, secret,
    h("button", { onClick: () => void saveSecret() }, "Salvar chave"),
    h("button", { className: "secondary", onClick: () => void removeSecret() }, "Remover")));
  const cliOnly = labeled("Comando", command, "Caminho do CLI. O login é o do próprio CLI (assinatura).");

  const syncDraft = () => {
    draft[shown] = { model: model.value, command: command.value, baseUrl: baseUrl.value };
  };
  const showProvider = () => {
    shown = provider.value as ProviderId;
    model.value = draft[shown].model;
    command.value = draft[shown].command;
    baseUrl.value = draft[shown].baseUrl;
    const status = statuses.find((item) => item.id === shown);
    const isApi = shown.endsWith("-api");
    apiOnly.hidden = !isApi;
    cliOnly.hidden = isApi;
    const summary = status === undefined ? "…" : h("span", { className: status.ready ? "ok" : "warn" }, `${status.ready ? "Pronto" : "Pendente"}: ${status.label} — ${status.detail}`);
    const hint = status !== undefined && !status.ready && status.loginCommand !== null ? h("div", {}, "No terminal: ", h("code", {}, status.loginCommand)) : "";
    statusBox.replaceChildren(summary, hint);
  };
  const refreshStatuses = async () => {
    statuses = await api.providers().catch(() => []);
    showProvider();
  };
  const saveSecret = async () => {
    if (secret.value.trim() === "") return;
    await api.setSecret(shown, secret.value.trim());
    secret.value = "";
    await refreshStatuses();
  };
  const removeSecret = async () => {
    await api.deleteSecret(shown);
    await refreshStatuses();
  };
  provider.addEventListener("change", () => {
    syncDraft();
    showProvider();
  });

  const instructions = textarea(config.instructions, 5);
  const attachments = textarea(config.attachments.join("\n"), 4);
  const mode = h("select", {}, h("option", { attrs: { value: "auto" } }, "Automático: responde perguntas detectadas"), h("option", { attrs: { value: "manual" } }, "Manual: só quando eu pedir"));
  mode.value = config.detection.mode;
  const sourceBoxes = (["system", "mic"] as const satisfies readonly SpeakerSource[]).map((source) => {
    const box = h("input", { attrs: { type: "checkbox" } });
    box.checked = config.detection.sources.includes(source);
    return { source, box };
  });
  const cooldown = input(String(Math.round(config.detection.cooldownMs / 1000)), { type: "number", min: "0" });
  const feedback = h("div", { className: "feedback" });

  const save = async () => {
    syncDraft();
    const next: AssistantConfig = {
      ...config,
      provider: provider.value as ProviderId,
      providers: draft,
      instructions: instructions.value,
      attachments: attachments.value.split("\n").map((line) => line.trim()).filter((line) => line !== ""),
      detection: { ...config.detection, mode: mode.value === "manual" ? "manual" : "auto", sources: sourceBoxes.filter((item) => item.box.checked).map((item) => item.source), cooldownMs: Math.max(0, Number(cooldown.value) || 0) * 1000 },
    };
    try {
      const result = await api.saveConfig(next);
      feedback.replaceChildren(h("span", { className: "ok" }, "Salvo."), ...result.warnings.map((warning) => h("div", { className: "warn" }, warning)));
      onSaved(result.config);
      await refreshStatuses();
    } catch (error) {
      feedback.replaceChildren(h("span", { className: "warn" }, error instanceof Error ? error.message : String(error)));
    }
  };

  root.replaceChildren(h("div", { className: "settings" },
    h("h3", {}, "Modelo"),
    labeled("Provedor", provider),
    statusBox,
    labeled("Modelo", model, "Vazio usa o padrão do CLI. Nas APIs é obrigatório."),
    cliOnly,
    apiOnly,
    h("h3", {}, "Contexto"),
    labeled("Prompt (instruções)", instructions, "Ex.: Sou o tech lead do projeto X; responda como eu responderia."),
    labeled("Arquivos e pastas anexados", attachments, "Um caminho por linha. Pastas são lidas recursivamente (sem node_modules, .git, binários)."),
    h("h3", {}, "Detecção"),
    labeled("Modo", mode),
    h("div", { className: "row" }, ...sourceBoxes.map((item) => h("label", { className: "check" }, item.box, item.source === "system" ? "Outros participantes" : "Meu microfone"))),
    labeled("Intervalo mínimo entre respostas automáticas (s)", cooldown),
    h("div", { className: "row" }, h("button", { onClick: () => void save() }, "Salvar")),
    feedback));
  showProvider();
  void refreshStatuses();
}
