import { writeFile } from "node:fs/promises";

interface Target {
  readonly type: string;
  readonly title: string;
  readonly webSocketDebuggerUrl: string;
}

const port = Number(process.env["WISPR_CDP_PORT"] ?? 9333);
const screenshotPath = process.argv[2];
const meetingTitle = process.env["WISPR_MEETING_TITLE"];
const injectProbe = process.env["WISPR_VERIFY_INJECT"] === "1";
const viaHubPage = process.env["WISPR_VERIFY_HUB"] === "1";
const extensionPrefix = "wispr-extension://wispr-assistant/";

interface ListedTarget extends Target {
  readonly url: string;
}

async function listTargets(): Promise<ListedTarget[]> {
  return (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as ListedTarget[];
}

const probeScript = `(() => {
  document.getElementById("wa-probe")?.remove();
  const frame = document.createElement("iframe");
  frame.id = "wa-probe";
  frame.src = "${extensionPrefix}?renderFileName=tab";
  frame.style.cssText = "position:fixed;left:80px;top:60px;width:900px;height:760px;z-index:99999;border:1px solid #ccc;background:#fff";
  addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow || !["subscribeValue", "invokeQuery", "invokeMutation", "renderLog"].includes(event.data?.type)) return;
    window.electron.ipc.send("extensionIframe:message", { extensionName: "wispr-assistant", message: event.data });
  });
  window.electron.ipc.on("extensionStore:response", (payload) => {
    if (payload.extensionName === "wispr-assistant" && !payload.instanceId) frame.contentWindow?.postMessage(payload.response, "*");
  });
  document.body.appendChild(frame);
  return true;
})()`;

async function tabIsConnected(renderFileName: string, ready: (text: string) => boolean): Promise<boolean> {
  let frameTarget: ListedTarget | undefined;
  for (let attempt = 0; attempt < 20 && frameTarget === undefined; attempt++) {
    frameTarget = (await listTargets()).find((target) => target.type === "iframe" && target.url.startsWith(extensionPrefix) && target.url.includes(`renderFileName=${renderFileName}`));
    if (frameTarget === undefined) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (frameTarget === undefined) return false;
  const frame = await CdpPage.open(frameTarget);
  try {
    for (let attempt = 0; attempt < 20; attempt++) {
      const text = await frame.evaluate("document.body.innerText");
      if (typeof text === "string" && !text.includes("Assistente desligado") && ready(text)) return true;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return false;
  } finally {
    frame.close();
  }
}

class CdpPage {
  readonly #socket: WebSocket;
  #nextId = 0;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
  }

  static async open(target: Target): Promise<CdpPage> {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    return new CdpPage(socket);
  }

  call(method: string, params: unknown = {}): Promise<Record<string, unknown>> {
    return new Promise((resolve) => {
      const id = ++this.#nextId;
      const timer = setTimeout(() => resolve({}), 10_000);
      const onMessage = (event: MessageEvent<string>) => {
        const message = JSON.parse(event.data) as { id?: number; result?: Record<string, unknown> };
        if (message.id !== id) return;
        clearTimeout(timer);
        this.#socket.removeEventListener("message", onMessage);
        resolve(message.result ?? {});
      };
      this.#socket.addEventListener("message", onMessage);
      this.#socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression: string): Promise<unknown> {
    const result = await this.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    return (result["result"] as { value?: unknown } | undefined)?.value;
  }

  async clickText(text: string): Promise<boolean> {
    const clicked = await this.evaluate(`(async () => {
      for (let attempt = 0; attempt < 20; attempt++) {
        const leaf = [...document.querySelectorAll("*")].find((el) => el.childElementCount === 0 && el.textContent?.trim() === ${JSON.stringify(text)} && el.getClientRects().length > 0);
        if (leaf) {
          (leaf.closest('button, a, [role="tab"], [role="button"]') ?? leaf).click();
          return true;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return false;
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    return clicked === true;
  }

  close(): void {
    this.#socket.close();
  }
}

const hubTarget = (await listTargets()).find((target) => target.type === "page" && target.title === "Wispr Flow");
if (hubTarget === undefined) throw new Error("Janela principal do Wispr Flow não encontrada; abra-o com: wispr-assistant launch --remote-debugging-port=9333");
const hub = await CdpPage.open(hubTarget);
const steps: [string, boolean][] = [];
if (viaHubPage) {
  steps.push(["item Assistente IA na barra lateral", await hub.clickText("Assistente IA")]);
  steps.push(["página do hub abre nas configurações, conectada ao daemon", await tabIsConnected("hub", (text) => text.includes("Provedor") && text.includes("Prompt (instruções)") && !text.includes("Verificando provedores"))]);
} else {
  if (injectProbe) {
    steps.push(["aba injetada pela ponte IPC do Wispr", (await hub.evaluate(probeScript)) === true]);
  } else {
    steps.push(["Notetaker", await hub.clickText("Notetaker")]);
    await openTabThroughUi();
  }
  steps.push(["aba conectada ao daemon pela extensão", await tabIsConnected("tab", (text) => text.includes("Respostas") && !text.includes("…"))]);
}

async function openTabThroughUi(): Promise<void> {
const firstMeeting = meetingTitle ?? (await hub.evaluate(`(() => {
  const lines = document.body.innerText.split("\\n");
  const index = lines.findIndex((line) => /^(TODAY|YESTERDAY|HOJE|ONTEM)/.test(line) || /^[A-Z]{3,}, [A-Z]{3} \\d+/.test(line));
  return index >= 0 ? lines[index + 1] : null;
})()`)) as string | null;
if (firstMeeting !== null) steps.push([`reunião "${firstMeeting}"`, await hub.clickText(firstMeeting)]);
const tabOk = await hub.clickText("Assistente");
steps.push(["aba Assistente", tabOk]);
await new Promise((resolve) => setTimeout(resolve, 2_000));
const frame = await hub.evaluate(`[...document.querySelectorAll("iframe, webview")].map((el) => el.getAttribute("src")).find((src) => src?.startsWith("wispr-extension://")) ?? null`);
steps.push([`iframe da extensão (${String(frame)})`, typeof frame === "string"]);
}
if (screenshotPath !== undefined) {
  const shot = await hub.call("Page.captureScreenshot", { format: "png" });
  if (typeof shot["data"] === "string") await writeFile(screenshotPath, Buffer.from(shot["data"], "base64"));
}
if (injectProbe) await hub.evaluate(`document.getElementById("wa-probe")?.remove()`);
hub.close();
for (const [label, ok] of steps) console.log(`${ok ? "✓" : "✗"} ${label}`);
process.exitCode = steps.every(([, ok]) => ok) ? 0 : 1;
