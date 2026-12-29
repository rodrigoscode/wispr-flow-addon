import type { AssistantConfig } from "../core/config.ts";
import type { EngineEvent, EngineSnapshot, Question } from "../core/engine.ts";
import type { ProviderId } from "../core/ports.ts";

export const extensionName = "wispr-assistant";
export const extensionOrigin = `wispr-extension://${extensionName}`;

export const wisprRenderFiles = { notepadTab: "tab", hubPage: "hub" } as const;
export type WisprSurface = "wispr-tab" | "wispr-hub";

export type ProviderKind = "cli" | "api";

export interface ProviderStatus {
  readonly id: ProviderId;
  readonly label: string;
  readonly kind: ProviderKind;
  readonly ready: boolean;
  readonly detail: string;
  readonly loginCommand: string | null;
}

export interface SourceStatus {
  readonly meetingsDir: string;
  readonly lastReadAtMs: number | null;
  readonly wisprExtensionSeenAtMs: number | null;
  readonly warnings: readonly string[];
}

export interface StateResponse {
  readonly version: string;
  readonly snapshot: EngineSnapshot;
  readonly config: AssistantConfig;
  readonly configWarnings: readonly string[];
  readonly source: SourceStatus;
}

export type ServerEvent =
  | EngineEvent
  | { readonly type: "state"; readonly state: StateResponse }
  | { readonly type: "config"; readonly config: AssistantConfig; readonly warnings: readonly string[] }
  | { readonly type: "source"; readonly source: SourceStatus };

export interface AskRequest {
  readonly text: string;
}

export interface AskResponse {
  readonly question: Question;
}

export interface SecretRequest {
  readonly value: string;
}

export interface WisprHello {
  readonly extensionVersion: string;
}

export interface WisprForwardedEvent {
  readonly kind: "notetakerState" | "transcriptChunk";
  readonly event: unknown;
}
