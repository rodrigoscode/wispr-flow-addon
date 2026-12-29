export type InlineToken = { readonly kind: "text" | "bold" | "code"; readonly text: string };
export type Block = { readonly kind: "paragraph" | "bullet" | "numbered"; readonly inline: readonly InlineToken[] };

export function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) tokens.push({ kind: "text", text: text.slice(last, match.index) });
    if (match[1] !== undefined) tokens.push({ kind: "bold", text: match[1] });
    else if (match[2] !== undefined) tokens.push({ kind: "code", text: match[2] });
    last = match.index + match[0].length;
  }
  if (last < text.length) tokens.push({ kind: "text", text: text.slice(last) });
  return tokens;
}

export function parseBlocks(markdown: string): Block[] {
  return markdown.split("\n").filter((line) => line.trim() !== "").map((line) => {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (bullet?.[1] !== undefined) return { kind: "bullet", inline: parseInline(bullet[1]) };
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (numbered?.[1] !== undefined) return { kind: "numbered", inline: parseInline(line.trim()) };
    return { kind: "paragraph", inline: parseInline(line.replace(/^#+\s*/, "")) };
  });
}

export function renderMarkdown(markdown: string): HTMLElement {
  const container = document.createElement("div");
  container.className = "md";
  let list: HTMLUListElement | null = null;
  for (const block of parseBlocks(markdown)) {
    const element = document.createElement(block.kind === "bullet" ? "li" : "p");
    for (const token of block.inline) {
      if (token.kind === "text") element.append(token.text);
      else {
        const node = document.createElement(token.kind === "bold" ? "strong" : "code");
        node.textContent = token.text;
        element.append(node);
      }
    }
    if (block.kind === "bullet") {
      list ??= container.appendChild(document.createElement("ul"));
      list.append(element);
    } else {
      list = null;
      container.append(element);
    }
  }
  return container;
}
