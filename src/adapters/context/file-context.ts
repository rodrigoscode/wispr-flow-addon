import { readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import type { ContextSnapshot, ContextSource } from "../../core/ports.ts";

export interface FileContextLimits {
  readonly maxFileBytes: number;
  readonly maxTotalChars: number;
  readonly maxDepth: number;
  readonly maxFilesPerDir: number;
}

export const defaultContextLimits: FileContextLimits = { maxFileBytes: 200_000, maxTotalChars: 400_000, maxDepth: 6, maxFilesPerDir: 400 };

const ignoredNames = new Set([".git", "node_modules", "dist", "build", "out", "target", ".venv", "venv", "__pycache__", ".next", ".cache", ".idea", ".vscode", "coverage"]);
const binaryExtensions = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|xz|7z|rar|mp[34]|wav|ogg|mov|mkv|avi|woff2?|ttf|otf|so|dylib|dll|exe|bin|class|jar|o|a|sqlite|db|lock)$/i;

export function expandHome(path: string): string {
  return path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
}

function looksBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, 8_000).includes(0);
}

interface Collector {
  readonly parts: string[];
  readonly warnings: string[];
  remaining: number;
}

async function addFile(path: string, label: string, limits: FileContextLimits, collector: Collector): Promise<void> {
  if (binaryExtensions.test(path) || collector.remaining <= 0) return;
  const info = await stat(path);
  if (info.size > limits.maxFileBytes) {
    collector.warnings.push(`${label}: ignorado (${Math.round(info.size / 1024)} KB, limite ${Math.round(limits.maxFileBytes / 1024)} KB)`);
    return;
  }
  const buffer = await readFile(path);
  if (looksBinary(buffer)) return;
  const text = buffer.toString("utf8");
  if (text.length > collector.remaining) {
    collector.warnings.push(`${label}: cortado, limite total de contexto atingido`);
  }
  const slice = text.slice(0, collector.remaining);
  collector.remaining -= slice.length;
  collector.parts.push(`<arquivo caminho="${label}">\n${slice}\n</arquivo>`);
}

async function addDir(root: string, dir: string, depth: number, limits: FileContextLimits, collector: Collector): Promise<void> {
  if (depth > limits.maxDepth || collector.remaining <= 0) return;
  const entries = (await readdir(dir, { withFileTypes: true }))
    .filter((entry) => !ignoredNames.has(entry.name) && !entry.name.startsWith("."))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, limits.maxFilesPerDir);
  for (const entry of entries) {
    const path = join(dir, entry.name);
    const label = `${basename(root)}/${relative(root, path)}`;
    if (entry.isDirectory()) await addDir(root, path, depth + 1, limits, collector);
    else if (entry.isFile()) await addFile(path, label, limits, collector);
  }
}

export class FileContextSource implements ContextSource {
  readonly #limits: FileContextLimits;

  constructor(limits: FileContextLimits = defaultContextLimits) {
    this.#limits = limits;
  }

  async load(paths: readonly string[]): Promise<ContextSnapshot> {
    const collector: Collector = { parts: [], warnings: [], remaining: this.#limits.maxTotalChars };
    const readableDirs: string[] = [];
    for (const raw of paths) {
      const path = resolve(expandHome(raw.trim()));
      try {
        const info = await stat(path);
        if (info.isDirectory()) {
          readableDirs.push(path);
          await addDir(path, path, 0, this.#limits, collector);
        } else {
          await addFile(path, basename(path), this.#limits, collector);
        }
      } catch (error) {
        collector.warnings.push(`${raw}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { text: collector.parts.join("\n\n"), readableDirs, warnings: collector.warnings };
  }
}
