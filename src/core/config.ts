import type { EngineSettings } from "./engine.ts";
import { isProviderId, providerIds, type ProviderId } from "./ports.ts";
import type { DetectionMode, DetectionSettings } from "./question-detector.ts";
import type { SpeakerSource } from "./transcript.ts";

export interface ProviderSettings {
  readonly model: string;
  readonly command: string;
  readonly baseUrl: string;
}

export interface AssistantConfig {
  readonly provider: ProviderId;
  readonly providers: Readonly<Record<ProviderId, ProviderSettings>>;
  readonly instructions: string;
  readonly attachments: readonly string[];
  readonly detection: DetectionSettings;
  readonly transcriptWindowChars: number;
  readonly maxConcurrentAnswers: number;
  readonly port: number;
}

export const defaultPort = 47615;

export const defaultConfig: AssistantConfig = {
  provider: "claude-cli",
  providers: {
    "claude-cli": { model: "sonnet", command: "claude", baseUrl: "" },
    "codex-cli": { model: "", command: "codex", baseUrl: "" },
    "gemini-cli": { model: "", command: "gemini", baseUrl: "" },
    "anthropic-api": { model: "claude-sonnet-5-5", command: "", baseUrl: "https://api.anthropic.com" },
    "openai-api": { model: "", command: "", baseUrl: "https://api.openai.com/v1" },
    "gemini-api": { model: "", command: "", baseUrl: "https://generativelanguage.googleapis.com" },
  },
  instructions: "",
  attachments: [],
  detection: { mode: "auto", sources: ["system"], minWords: 3, cooldownMs: 8_000, maxAgeMs: 90_000 },
  transcriptWindowChars: 12_000,
  maxConcurrentAnswers: 2,
  port: defaultPort,
};

export interface ParsedConfig {
  readonly config: AssistantConfig;
  readonly warnings: readonly string[];
}

type Raw = Readonly<Record<string, unknown>>;

function asRaw(value: unknown): Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Raw) : {};
}

class FieldReader {
  readonly warnings: string[] = [];

  string(raw: Raw, key: string, fallback: string, path: string): string {
    const value = raw[key];
    if (value === undefined) return fallback;
    if (typeof value === "string") return value;
    this.warnings.push(`${path}.${key} deveria ser texto; usando o padrão.`);
    return fallback;
  }

  integer(raw: Raw, key: string, fallback: number, path: string, min: number, max: number): number {
    const value = raw[key];
    if (value === undefined) return fallback;
    if (typeof value === "number" && Number.isInteger(value) && value >= min && value <= max) return value;
    this.warnings.push(`${path}.${key} deveria ser inteiro entre ${min} e ${max}; usando ${fallback}.`);
    return fallback;
  }

  strings(raw: Raw, key: string, fallback: readonly string[], path: string): readonly string[] {
    const value = raw[key];
    if (value === undefined) return fallback;
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value;
    this.warnings.push(`${path}.${key} deveria ser uma lista de textos; usando o padrão.`);
    return fallback;
  }
}

const speakerSources: readonly SpeakerSource[] = ["mic", "system", "unknown"];

function isDetectionMode(value: unknown): value is DetectionMode {
  return value === "auto" || value === "manual";
}

export function parseConfig(input: unknown): ParsedConfig {
  const raw = asRaw(input);
  const read = new FieldReader();
  const providerValue = raw["provider"];
  let provider = defaultConfig.provider;
  if (isProviderId(providerValue)) provider = providerValue;
  else if (providerValue !== undefined) read.warnings.push(`provider ${JSON.stringify(providerValue)} desconhecido; use um de: ${providerIds.join(", ")}.`);

  const rawProviders = asRaw(raw["providers"]);
  const providers = Object.fromEntries(providerIds.map((id) => {
    const defaults = defaultConfig.providers[id];
    const entry = asRaw(rawProviders[id]);
    const path = `providers.${id}`;
    return [id, {
      model: read.string(entry, "model", defaults.model, path),
      command: read.string(entry, "command", defaults.command, path),
      baseUrl: read.string(entry, "baseUrl", defaults.baseUrl, path).replace(/\/+$/, ""),
    }];
  })) as Record<ProviderId, ProviderSettings>;

  const rawDetection = asRaw(raw["detection"]);
  const modeValue = rawDetection["mode"];
  const sources = read.strings(rawDetection, "sources", defaultConfig.detection.sources, "detection").filter((source): source is SpeakerSource => (speakerSources as readonly string[]).includes(source));
  const detection: DetectionSettings = {
    mode: isDetectionMode(modeValue) ? modeValue : defaultConfig.detection.mode,
    sources,
    minWords: read.integer(rawDetection, "minWords", defaultConfig.detection.minWords, "detection", 1, 50),
    cooldownMs: read.integer(rawDetection, "cooldownMs", defaultConfig.detection.cooldownMs, "detection", 0, 600_000),
    maxAgeMs: read.integer(rawDetection, "maxAgeMs", defaultConfig.detection.maxAgeMs, "detection", 1_000, 3_600_000),
  };
  if (modeValue !== undefined && !isDetectionMode(modeValue)) read.warnings.push('detection.mode deveria ser "auto" ou "manual".');

  const config: AssistantConfig = {
    provider,
    providers,
    instructions: read.string(raw, "instructions", defaultConfig.instructions, "config"),
    attachments: read.strings(raw, "attachments", defaultConfig.attachments, "config"),
    detection,
    transcriptWindowChars: read.integer(raw, "transcriptWindowChars", defaultConfig.transcriptWindowChars, "config", 500, 200_000),
    maxConcurrentAnswers: read.integer(raw, "maxConcurrentAnswers", defaultConfig.maxConcurrentAnswers, "config", 1, 8),
    port: read.integer(raw, "port", defaultConfig.port, "config", 1_024, 65_535),
  };
  return { config, warnings: read.warnings };
}

export function engineSettings(config: AssistantConfig): EngineSettings {
  return {
    detection: config.detection,
    instructions: config.instructions,
    attachments: config.attachments,
    transcriptWindowChars: config.transcriptWindowChars,
    maxConcurrentAnswers: config.maxConcurrentAnswers,
  };
}
