export const integrationMarker = "X-Wispr-Assistant=1";

function splitExec(exec: string): { readonly program: string; readonly args: string } {
  const match = /^("[^"]+"|\S+)\s*(.*)$/.exec(exec.trim());
  return { program: match?.[1] ?? exec, args: match?.[2] ?? "" };
}

function rewriteLine(line: string, appImage: string, launcher: string): string {
  if (!line.startsWith("Exec=") && !line.startsWith("TryExec=")) return line;
  const separator = line.indexOf("=");
  const key = line.slice(0, separator);
  const { program, args } = splitExec(line.slice(separator + 1));
  if (program.replace(/^"|"$/g, "") !== appImage) return line;
  if (key === "TryExec") return `TryExec=${launcher}`;
  return `Exec=${launcher} launch${args === "" ? "" : ` ${args}`}`;
}

export function rewriteDesktopEntry(content: string, appImage: string, launcher: string): { readonly content: string; readonly changed: boolean } {
  const original = content.split("\n");
  const lines = original.map((line) => rewriteLine(line, appImage, launcher));
  const changed = lines.some((line, index) => line !== original[index]);
  if (changed && !lines.includes(integrationMarker)) {
    const desktopEntryIndex = lines.indexOf("[Desktop Entry]");
    lines.splice(desktopEntryIndex + 1, 0, integrationMarker);
  }
  return { content: lines.join("\n"), changed };
}

export function restoreDesktopEntry(content: string, appImage: string, launcher: string): string {
  return content
    .split("\n")
    .filter((line) => line !== integrationMarker)
    .map((line) => {
      if (line === `TryExec=${launcher}`) return `TryExec=${appImage}`;
      if (line.startsWith(`Exec=${launcher} launch`)) return `Exec=${appImage}${line.slice(`Exec=${launcher} launch`.length)}`;
      return line;
    })
    .join("\n");
}

export interface SystemdUnits {
  readonly [fileName: string]: string;
}

export function systemdUnits(launcher: string, watchedPaths: readonly string[]): SystemdUnits {
  return {
    "wispr-assistant.service": [
      "[Unit]",
      "Description=Wispr Assistant (assistente de reunião do Wispr Flow)",
      "After=graphical-session.target",
      "",
      "[Service]",
      `ExecStart=${launcher} daemon`,
      "Restart=on-failure",
      "RestartSec=3",
      "",
      "[Install]",
      "WantedBy=default.target",
      "",
    ].join("\n"),
    "wispr-assistant-integrate.service": [
      "[Unit]",
      "Description=Reaplica a integração do Wispr Assistant após atualização do Wispr Flow",
      "",
      "[Service]",
      "Type=oneshot",
      `ExecStart=${launcher} integrate --quiet`,
      "",
    ].join("\n"),
    "wispr-assistant-integrate.path": [
      "[Unit]",
      "Description=Observa o AppImage e os atalhos do Wispr Flow",
      "",
      "[Path]",
      ...watchedPaths.map((path) => `PathChanged=${path}`),
      "Unit=wispr-assistant-integrate.service",
      "",
      "[Install]",
      "WantedBy=default.target",
      "",
    ].join("\n"),
  };
}
