import type { AssistantConfig } from "../../core/config.ts";
import type { LlmProvider, ProviderId } from "../../core/ports.ts";
import type { ProviderKind, ProviderStatus } from "../../shared/api.ts";
import type { SecretStore } from "../secrets/secret-store.ts";
import { ClaudeCliProvider } from "./claude-cli.ts";
import { CodexCliProvider } from "./codex-cli.ts";
import { GeminiCliProvider } from "./gemini-cli.ts";
import { AnthropicApiProvider, GeminiApiProvider, OpenAiCompatibleProvider } from "./http-providers.ts";
import { runProcess } from "./process.ts";

export interface ProviderDescriptor {
  readonly id: ProviderId;
  readonly label: string;
  readonly kind: ProviderKind;
  readonly envVar: string | null;
  readonly loginArgs: readonly string[] | null;
  readonly requiresModel: boolean;
}

export const providerDescriptors: Readonly<Record<ProviderId, ProviderDescriptor>> = {
  "claude-cli": { id: "claude-cli", label: "Claude (assinatura, via Claude Code)", kind: "cli", envVar: null, loginArgs: ["auth", "login"], requiresModel: false },
  "codex-cli": { id: "codex-cli", label: "Codex (assinatura ChatGPT, via Codex CLI)", kind: "cli", envVar: null, loginArgs: ["login"], requiresModel: false },
  "gemini-cli": { id: "gemini-cli", label: "Gemini (conta Google, via Gemini CLI)", kind: "cli", envVar: null, loginArgs: [], requiresModel: false },
  "anthropic-api": { id: "anthropic-api", label: "Anthropic API (chave)", kind: "api", envVar: "ANTHROPIC_API_KEY", loginArgs: null, requiresModel: true },
  "openai-api": { id: "openai-api", label: "OpenAI ou compatível: OpenRouter, Groq, Ollama (chave)", kind: "api", envVar: "OPENAI_API_KEY", loginArgs: null, requiresModel: true },
  "gemini-api": { id: "gemini-api", label: "Gemini API (chave)", kind: "api", envVar: "GEMINI_API_KEY", loginArgs: null, requiresModel: true },
};

export class ProviderRegistry {
  readonly #secrets: SecretStore;
  readonly #env: NodeJS.ProcessEnv;

  constructor(secrets: SecretStore, env: NodeJS.ProcessEnv = process.env) {
    this.#secrets = secrets;
    this.#env = env;
  }

  async apiKey(id: ProviderId): Promise<string | null> {
    const envVar = providerDescriptors[id].envVar;
    return (await this.#secrets.get(id)) ?? (envVar === null ? null : this.#env[envVar] ?? null);
  }

  async create(config: AssistantConfig, id: ProviderId = config.provider): Promise<LlmProvider> {
    const settings = config.providers[id];
    const model = settings.model.trim() === "" ? null : settings.model.trim();
    const descriptor = providerDescriptors[id];
    if (descriptor.kind === "cli") {
      if (id === "claude-cli") return new ClaudeCliProvider({ command: settings.command, model });
      if (id === "codex-cli") return new CodexCliProvider({ command: settings.command, model });
      return new GeminiCliProvider({ command: settings.command, model });
    }
    const apiKey = await this.apiKey(id);
    if (apiKey === null) throw new Error(`Sem chave para ${descriptor.label}. Cadastre em Configurações ou rode: wispr-assistant login ${id}`);
    if (model === null) throw new Error(`Defina o modelo de ${descriptor.label} em Configurações.`);
    const options = { apiKey, model, baseUrl: settings.baseUrl };
    if (id === "anthropic-api") return new AnthropicApiProvider(options);
    if (id === "openai-api") return new OpenAiCompatibleProvider(options);
    return new GeminiApiProvider(options);
  }

  async status(config: AssistantConfig, id: ProviderId): Promise<ProviderStatus> {
    const descriptor = providerDescriptors[id];
    const base = { id, label: descriptor.label, kind: descriptor.kind };
    if (descriptor.kind === "api") {
      const hasKey = (await this.apiKey(id)) !== null;
      const hasModel = config.providers[id].model.trim() !== "";
      const ready = hasKey && hasModel;
      const detail = !hasKey ? "sem chave cadastrada" : hasModel ? `modelo ${config.providers[id].model}` : "defina o modelo";
      return { ...base, ready, detail, loginCommand: `wispr-assistant login ${id}` };
    }
    const command = config.providers[id].command;
    const loginCommand = `${command} ${(descriptor.loginArgs ?? []).join(" ")}`.trim();
    if (id === "claude-cli") {
      const result = await runProcess(command, ["auth", "status"], 15_000);
      if (result.code === null) return { ...base, ready: false, detail: `"${command}" não encontrado`, loginCommand };
      const loggedIn = /"loggedIn"\s*:\s*true/.test(result.output);
      return { ...base, ready: loggedIn, detail: loggedIn ? "conectado" : "faça login", loginCommand };
    }
    if (id === "codex-cli") {
      const result = await runProcess(command, ["login", "status"], 15_000);
      if (result.code === null) return { ...base, ready: false, detail: `"${command}" não encontrado`, loginCommand };
      return { ...base, ready: result.code === 0, detail: result.code === 0 ? result.output.trim().split("\n")[0] ?? "conectado" : "faça login", loginCommand };
    }
    const result = await runProcess(command, ["--version"], 15_000);
    if (result.code !== 0) return { ...base, ready: false, detail: `"${command}" não encontrado; instale com: npm i -g @google/gemini-cli`, loginCommand };
    return { ...base, ready: true, detail: `instalado (${result.output.trim()}); o login é checado na primeira pergunta`, loginCommand };
  }
}
