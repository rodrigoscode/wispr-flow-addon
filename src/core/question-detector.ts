import type { SpeakerSource, Utterance } from "./transcript.ts";

export type DetectionMode = "auto" | "manual";

export interface DetectionSettings {
  readonly mode: DetectionMode;
  readonly sources: readonly SpeakerSource[];
  readonly minWords: number;
  readonly cooldownMs: number;
  readonly maxAgeMs: number;
}

const leadingFillers = new Set([
  "e", "mas", "entao", "cara", "tipo", "ai", "olha", "bom", "beleza", "ok", "pessoal", "gente", "agora", "so", "and", "but", "so", "okay", "well", "hey", "now",
]);

const interrogativeStarts = [
  "como", "qual", "quais", "quando", "onde", "aonde", "quem", "quanto", "quantos", "quantas", "por que", "porque", "pra que", "para que", "o que", "que tal",
  "sera que", "voce sabe", "voces sabem", "alguem sabe", "voce consegue", "voces conseguem", "voce pode", "voces podem", "da pra", "da para", "tem como", "e possivel",
  "what", "how", "why", "when", "where", "who", "whom", "which", "whose", "can you", "could you", "would you", "do you", "does", "did", "is there", "are there", "should we", "is it", "are we", "have you",
];

const statementOpeners = /^(como (eu|a gente|voce|voces|ja) (disse|falei|mencionei|comentei|expliquei|sabe|sabem)|quando eu|onde eu|como sempre|como combinado)( |$)/;

const interrogativePhrases = [
  "voce sabe", "voces sabem", "alguem sabe", "sabe me dizer", "sabem me dizer", "pode explicar", "podem explicar", "consegue explicar", "qual a diferenca", "o que voce acha", "o que voces acham",
  "do you know", "can you explain", "what do you think", "any idea", "does anyone know",
];

export function normalizeForMatching(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}?\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function withoutLeadingFillers(normalized: string): string {
  const words = normalized.split(" ");
  let start = 0;
  while (start < words.length - 1 && leadingFillers.has(words[start] ?? "")) start++;
  return words.slice(start).join(" ");
}

function startsWithAny(text: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => text === prefix || text.startsWith(`${prefix} `) || text.startsWith(`${prefix}?`));
}

export function isLikelyQuestion(text: string, minWords = 3): boolean {
  const normalized = normalizeForMatching(text);
  const wordCount = normalized.split(" ").filter((word) => word.replace("?", "") !== "").length;
  if (wordCount < minWords) return false;
  if (normalized.includes("?")) return true;
  const sentences = text.split(/(?<=[.!?;:])\s+/).map(normalizeForMatching);
  return sentences.some((sentence) => {
    const core = withoutLeadingFillers(sentence);
    if (statementOpeners.test(core)) return false;
    return startsWithAny(core, interrogativeStarts) || interrogativePhrases.some((phrase) => core.includes(phrase));
  });
}

export class QuestionDetector {
  readonly #triggered = new Set<string>();
  #lastTriggerAtMs = Number.NEGATIVE_INFINITY;

  consider(utterance: Utterance, settings: DetectionSettings, nowMs: number): boolean {
    if (settings.mode !== "auto") return false;
    if (this.#triggered.has(utterance.id)) return false;
    if (!settings.sources.includes(utterance.source)) return false;
    if (nowMs - utterance.endEpochMs > settings.maxAgeMs) return false;
    if (nowMs - this.#lastTriggerAtMs < settings.cooldownMs) return false;
    if (!isLikelyQuestion(utterance.text, settings.minWords)) return false;
    this.#triggered.add(utterance.id);
    this.#lastTriggerAtMs = nowMs;
    return true;
  }

  reset(): void {
    this.#triggered.clear();
    this.#lastTriggerAtMs = Number.NEGATIVE_INFINITY;
  }
}
