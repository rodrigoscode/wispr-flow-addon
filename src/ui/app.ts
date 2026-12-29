import type { AssistantConfig } from "../core/config.ts";
import type { Answer, EngineSnapshot, Question } from "../core/engine.ts";
import { speakerLabel, type Utterance } from "../core/transcript.ts";
import type { ServerEvent, SourceStatus, WisprSurface } from "../shared/api.ts";
import type { ApiClient } from "./api-client.ts";
import { h, timeOf } from "./dom.ts";
import { renderMarkdown } from "./markdown.ts";
import { renderSettings } from "./settings-view.ts";

export type Surface = WisprSurface | "window";
type View = "answers" | "transcript" | "settings";

interface UiState {
  connected: boolean;
  view: View;
  meetingId: string | null;
  utterances: Map<string, Utterance>;
  questions: Question[];
  answers: Map<string, Answer>;
  config: AssistantConfig | null;
  source: SourceStatus | null;
  error: string | null;
}

function applySnapshot(state: UiState, snapshot: EngineSnapshot): void {
  state.meetingId = snapshot.meetingId;
  state.utterances = new Map(snapshot.utterances.map((utterance) => [utterance.id, utterance]));
  state.questions = [...snapshot.questions];
  state.answers = new Map(snapshot.answers.map((answer) => [answer.questionId, answer]));
}

function applyEvent(state: UiState, event: ServerEvent): void {
  switch (event.type) {
    case "state":
      applySnapshot(state, event.state.snapshot);
      state.config = event.state.config;
      state.source = event.state.source;
      return;
    case "meeting":
      state.meetingId = event.meetingId;
      state.utterances = new Map();
      return;
    case "utterance":
      state.utterances.set(event.utterance.id, event.utterance);
      return;
    case "question":
      state.questions.push(event.question);
      return;
    case "answer":
      state.answers.set(event.answer.questionId, event.answer);
      return;
    case "config":
      state.config = event.config;
      return;
    case "source":
      state.source = event.source;
      return;
  }
}

const statusText: Readonly<Record<Answer["status"], string>> = { streaming: "respondendo…", done: "", error: "erro", cancelled: "cancelada" };

export function mountApp(root: HTMLElement, api: ApiClient, surface: Surface): void {
  const initialView: View = surface === "wispr-hub" ? "settings" : "answers";
  const state: UiState = { connected: false, view: initialView, meetingId: null, utterances: new Map(), questions: [], answers: new Map(), config: null, source: null, error: null };
  root.classList.add("wa-root", `wa-${surface}`);
  const header = h("header", { className: "wa-header" });
  const body = h("main", { className: "wa-body" });
  const composer = h("form", { className: "wa-composer" });
  const questionInput = h("input", { attrs: { placeholder: "Pergunte algo sobre a reunião ou os arquivos…", "aria-label": "Pergunta" } });
  composer.append(questionInput, h("button", { attrs: { type: "submit" } }, "Perguntar"));
  composer.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = questionInput.value.trim();
    if (text === "") return;
    questionInput.value = "";
    state.view = "answers";
    api.ask(text).catch((error: unknown) => showError(error));
  });
  root.replaceChildren(header, body, composer);

  let frame = 0;
  const schedule = () => {
    if (frame !== 0) return;
    frame = window.setTimeout(() => {
      frame = 0;
      render();
    }, 16);
  };
  const showError = (error: unknown) => {
    state.error = error instanceof Error ? error.message : String(error);
    schedule();
  };
  const go = (view: View) => {
    state.view = view;
    render();
  };

  const tab = (view: View, label: string) => h("button", { className: state.view === view ? "tab active" : "tab", onClick: () => go(view) }, label);

  const renderHeader = () => {
    const provider = state.config?.provider ?? "…";
    const mode = state.config?.detection.mode === "manual" ? "manual" : "automático";
    header.replaceChildren(
      h("nav", { className: "tabs" }, tab("answers", "Respostas"), tab("transcript", "Transcrição"), tab("settings", "Configurações")),
      h("div", { className: "meta" },
        h("span", { className: state.connected ? "dot on" : "dot off", title: state.connected ? "conectado ao assistente" : "assistente desligado" }),
        `${provider} · ${mode}`),
    );
  };

  const answerCard = (question: Question) => {
    const answer = state.answers.get(question.id);
    const busy = answer?.status === "streaming";
    return h("article", { className: `card ${answer?.status ?? "pending"}` },
      h("div", { className: "q" },
        h("span", { className: "who" }, `${question.askedBy} · ${timeOf(question.createdAtMs)}${question.origin === "auto" ? " · detectada" : ""}`),
        h("p", {}, question.text)),
      h("div", { className: "a" },
        answer === undefined ? h("span", { className: "muted" }, "na fila…") : answer.text === "" && busy ? h("span", { className: "muted" }, "pensando…") : renderMarkdown(answer.text),
        answer?.error === null || answer === undefined ? null : h("p", { className: "warn" }, answer.error)),
      h("footer", {},
        h("span", { className: "muted" }, answer === undefined ? "" : `${answer.providerId ?? ""} ${statusText[answer.status]}`),
        busy ? h("button", { className: "link", onClick: () => void api.cancel(question.id) }, "cancelar") : null,
        answer !== undefined && answer.text !== "" ? h("button", { className: "link", onClick: () => void navigator.clipboard.writeText(answer.text) }, "copiar") : null));
  };

  const renderAnswers = () => {
    const items = [...state.questions].reverse();
    if (items.length === 0) {
      return h("div", { className: "empty" },
        h("p", {}, state.meetingId === null ? "Nenhuma reunião encontrada ainda." : "Ouvindo a reunião. Quando alguém fizer uma pergunta, a resposta aparece aqui."),
        h("p", { className: "muted" }, "Você também pode clicar numa fala em Transcrição ou digitar uma pergunta abaixo."));
    }
    return h("div", { className: "list" }, ...items.map(answerCard));
  };

  const renderTranscript = () => {
    const utterances = [...state.utterances.values()].sort((a, b) => b.startEpochMs - a.startEpochMs).slice(0, 200);
    if (utterances.length === 0) return h("div", { className: "empty" }, h("p", {}, "Sem falas ainda."));
    return h("div", { className: "list" }, ...utterances.map((utterance) => h("div", { className: "utterance" },
      h("span", { className: "who" }, `${speakerLabel(utterance)} · ${timeOf(utterance.startEpochMs)}`),
      h("p", {}, utterance.text),
      h("button", { className: "link", onClick: () => {
        state.view = "answers";
        api.askAboutUtterance(utterance.id).catch((error: unknown) => showError(error));
      } }, "responder isto"))));
  };

  let settingsMounted = false;
  const render = () => {
    renderHeader();
    composer.hidden = state.view === "settings";
    const banner = !state.connected
      ? h("div", { className: "banner warn" }, "Assistente desligado. Inicie com ", h("code", {}, "systemctl --user start wispr-assistant"), " ou ", h("code", {}, "wispr-assistant daemon"), ".")
      : state.error !== null ? h("div", { className: "banner warn", onClick: () => { state.error = null; render(); } }, state.error) : null;
    const warnings = state.source?.warnings ?? [];
    const sourceBanner = warnings.length > 0 ? h("div", { className: "banner warn" }, warnings.at(-1) ?? "") : null;
    if (state.view === "settings") {
      if (settingsMounted) return;
      settingsMounted = true;
      const container = h("div");
      body.replaceChildren(...[banner, container].filter((node) => node !== null));
      if (state.config !== null) renderSettings(container, state.config, api, (config) => { state.config = config; renderHeader(); });
      else container.append(h("p", { className: "muted" }, "Conecte ao assistente para configurar."));
      return;
    }
    settingsMounted = false;
    body.replaceChildren(...[banner, sourceBanner, state.view === "answers" ? renderAnswers() : renderTranscript()].filter((node) => node !== null));
  };

  api.subscribe((event) => {
    applyEvent(state, event);
    if (event.type === "state" && state.view === "settings") settingsMounted = false;
    schedule();
  }, (connected) => {
    state.connected = connected;
    schedule();
  });
  render();
}
