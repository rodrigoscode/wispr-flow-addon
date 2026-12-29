export interface AnswerPromptInput {
  readonly contextText: string;
  readonly transcript: string;
  readonly question: string;
  readonly askedBy: string;
}

const baseSystemPrompt = [
  "Você é um assistente que acompanha uma reunião ao vivo e ajuda o usuário a responder perguntas na hora.",
  "Responda de forma direta e curta (no máximo 6 frases ou tópicos), no mesmo idioma da pergunta, num texto que o usuário consiga ler em voz alta.",
  "Use o contexto anexado e a transcrição quando forem relevantes. Se faltar informação, diga exatamente o que falta em vez de inventar.",
  "A transcrição é automática e pode ter erros de reconhecimento de fala; interprete pelo sentido.",
].join("\n");

export function buildSystemPrompt(userInstructions: string): string {
  const trimmed = userInstructions.trim();
  if (trimmed === "") return baseSystemPrompt;
  return `${baseSystemPrompt}\n\nInstruções do usuário:\n${trimmed}`;
}

export function buildAnswerPrompt(input: AnswerPromptInput): string {
  const sections: string[] = [];
  if (input.contextText.trim() !== "") sections.push(`<contexto_anexado>\n${input.contextText.trim()}\n</contexto_anexado>`);
  if (input.transcript.trim() !== "") sections.push(`<transcricao_recente>\n${input.transcript.trim()}\n</transcricao_recente>`);
  sections.push(`<pergunta autor="${input.askedBy}">\n${input.question.trim()}\n</pergunta>`);
  sections.push("Responda à pergunta acima.");
  return sections.join("\n\n");
}
