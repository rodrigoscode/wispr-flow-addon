import { buildAnswerPrompt, buildSystemPrompt } from "./prompt.ts";
import type { ContextSource, LlmProvider, ProviderId } from "./ports.ts";
import { QuestionDetector, type DetectionSettings } from "./question-detector.ts";
import { TranscriptBuffer, formatTranscript, speakerLabel, type Utterance } from "./transcript.ts";

export interface EngineSettings {
  readonly detection: DetectionSettings;
  readonly instructions: string;
  readonly attachments: readonly string[];
  readonly transcriptWindowChars: number;
  readonly maxConcurrentAnswers: number;
}

export type QuestionOrigin = "auto" | "manual";

export interface Question {
  readonly id: string;
  readonly meetingId: string | null;
  readonly utteranceId: string | null;
  readonly text: string;
  readonly askedBy: string;
  readonly origin: QuestionOrigin;
  readonly createdAtMs: number;
}

export type AnswerStatus = "streaming" | "done" | "error" | "cancelled";

export interface Answer {
  readonly questionId: string;
  readonly providerId: ProviderId | null;
  readonly text: string;
  readonly status: AnswerStatus;
  readonly error: string | null;
  readonly startedAtMs: number;
  readonly finishedAtMs: number | null;
}

export interface EngineSnapshot {
  readonly meetingId: string | null;
  readonly utterances: readonly Utterance[];
  readonly questions: readonly Question[];
  readonly answers: readonly Answer[];
}

export type EngineEvent =
  | { readonly type: "meeting"; readonly meetingId: string | null }
  | { readonly type: "utterance"; readonly utterance: Utterance }
  | { readonly type: "question"; readonly question: Question }
  | { readonly type: "answer"; readonly answer: Answer };

export interface EngineDeps {
  readonly provider: () => LlmProvider | Promise<LlmProvider>;
  readonly context: ContextSource;
  readonly settings: () => EngineSettings;
  readonly now: () => number;
  readonly newId: () => string;
}

export interface AskOptions {
  readonly utteranceId?: string;
  readonly askedBy?: string;
}

export class AssistantEngine {
  readonly #deps: EngineDeps;
  readonly #listeners = new Set<(event: EngineEvent) => void>();
  readonly #transcript = new TranscriptBuffer();
  readonly #detector = new QuestionDetector();
  readonly #questions: Question[] = [];
  readonly #answers = new Map<string, Answer>();
  readonly #inflight = new Map<string, AbortController>();
  #meetingId: string | null = null;

  constructor(deps: EngineDeps) {
    this.#deps = deps;
  }

  on(listener: (event: EngineEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  get meetingId(): string | null {
    return this.#meetingId;
  }

  setMeeting(meetingId: string | null): void {
    if (meetingId === this.#meetingId) return;
    this.#meetingId = meetingId;
    this.#transcript.clear();
    this.#detector.reset();
    this.#emit({ type: "meeting", meetingId });
  }

  ingest(utterance: Utterance): void {
    if (utterance.meetingId !== this.#meetingId) this.setMeeting(utterance.meetingId);
    const result = this.#transcript.upsert(utterance);
    if (result === "unchanged") return;
    this.#emit({ type: "utterance", utterance });
    if (this.#detector.consider(utterance, this.#deps.settings().detection, this.#deps.now())) {
      this.#startQuestion(utterance.text, "auto", { utteranceId: utterance.id, askedBy: speakerLabel(utterance) });
    }
  }

  ask(text: string, options: AskOptions = {}): Question {
    return this.#startQuestion(text, "manual", options);
  }

  askAboutUtterance(utteranceId: string): Question | null {
    const utterance = this.#transcript.get(utteranceId);
    if (utterance === undefined) return null;
    return this.#startQuestion(utterance.text, "manual", { utteranceId, askedBy: speakerLabel(utterance) });
  }

  cancel(questionId: string): boolean {
    const controller = this.#inflight.get(questionId);
    if (controller === undefined) return false;
    controller.abort();
    return true;
  }

  snapshot(): EngineSnapshot {
    return {
      meetingId: this.#meetingId,
      utterances: this.#transcript.ordered(),
      questions: [...this.#questions],
      answers: [...this.#answers.values()],
    };
  }

  #startQuestion(text: string, origin: QuestionOrigin, options: AskOptions): Question {
    const question: Question = {
      id: this.#deps.newId(),
      meetingId: this.#meetingId,
      utteranceId: options.utteranceId ?? null,
      text: text.trim(),
      askedBy: options.askedBy ?? "Você",
      origin,
      createdAtMs: this.#deps.now(),
    };
    this.#questions.push(question);
    this.#emit({ type: "question", question });
    this.#makeRoomForAnswer();
    void this.#answer(question);
    return question;
  }

  #makeRoomForAnswer(): void {
    const limit = Math.max(1, this.#deps.settings().maxConcurrentAnswers);
    const running = [...this.#inflight.keys()];
    while (running.length >= limit) {
      const oldest = running.shift();
      if (oldest !== undefined) this.#inflight.get(oldest)?.abort();
    }
  }

  async #answer(question: Question): Promise<void> {
    const controller = new AbortController();
    this.#inflight.set(question.id, controller);
    const settings = this.#deps.settings();
    let provider: LlmProvider;
    try {
      provider = await this.#deps.provider();
    } catch (error) {
      this.#inflight.delete(question.id);
      this.#setAnswer({ questionId: question.id, providerId: null, text: "", status: "error", error: errorMessage(error), startedAtMs: this.#deps.now(), finishedAtMs: this.#deps.now() });
      return;
    }
    let answer: Answer = { questionId: question.id, providerId: provider.id, text: "", status: "streaming", error: null, startedAtMs: this.#deps.now(), finishedAtMs: null };
    this.#setAnswer(answer);
    try {
      const context = await this.#deps.context.load(settings.attachments);
      const transcript = formatTranscript(this.#transcript.tail(settings.transcriptWindowChars));
      const prompt = buildAnswerPrompt({ contextText: context.text, transcript, question: question.text, askedBy: question.askedBy });
      for await (const delta of provider.complete({ system: buildSystemPrompt(settings.instructions), prompt, readableDirs: context.readableDirs, signal: controller.signal })) {
        if (controller.signal.aborted) break;
        answer = { ...answer, text: answer.text + delta };
        this.#setAnswer(answer);
      }
      const status: AnswerStatus = controller.signal.aborted ? "cancelled" : "done";
      this.#setAnswer({ ...answer, status, finishedAtMs: this.#deps.now() });
    } catch (error) {
      const status: AnswerStatus = controller.signal.aborted ? "cancelled" : "error";
      this.#setAnswer({ ...answer, status, error: status === "error" ? errorMessage(error) : null, finishedAtMs: this.#deps.now() });
    } finally {
      this.#inflight.delete(question.id);
    }
  }

  #setAnswer(answer: Answer): void {
    this.#answers.set(answer.questionId, answer);
    this.#emit({ type: "answer", answer });
  }

  #emit(event: EngineEvent): void {
    for (const listener of this.#listeners) listener(event);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
