import { spawn } from "node:child_process";
import { join } from "node:path";
import { readJsonFile, writeJsonFileAtomic } from "../config/json-file.ts";

export interface SecretStore {
  readonly kind: "keyring" | "file";
  get(account: string): Promise<string | null>;
  set(account: string, value: string): Promise<void>;
  delete(account: string): Promise<void>;
}

interface CommandResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run(command: string, args: readonly string[], input = ""): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

const service = "wispr-assistant";

export class LibsecretStore implements SecretStore {
  readonly kind = "keyring" as const;

  static async available(): Promise<boolean> {
    try {
      const result = await run("secret-tool", ["--version"]);
      return result.code === 0;
    } catch {
      return false;
    }
  }

  async get(account: string): Promise<string | null> {
    const result = await run("secret-tool", ["lookup", "service", service, "account", account]);
    return result.code === 0 && result.stdout !== "" ? result.stdout : null;
  }

  async set(account: string, value: string): Promise<void> {
    const result = await run("secret-tool", ["store", `--label=Wispr Assistant (${account})`, "service", service, "account", account], value);
    if (result.code !== 0) throw new Error(`secret-tool store falhou: ${result.stderr.trim()}`);
  }

  async delete(account: string): Promise<void> {
    await run("secret-tool", ["clear", "service", service, "account", account]);
  }
}

export class FileSecretStore implements SecretStore {
  readonly kind = "file" as const;
  readonly #path: string;

  constructor(configDir: string) {
    this.#path = join(configDir, "secrets.json");
  }

  async #read(): Promise<Record<string, string>> {
    const raw = await readJsonFile(this.#path);
    if (typeof raw !== "object" || raw === null) return {};
    return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  }

  async get(account: string): Promise<string | null> {
    return (await this.#read())[account] ?? null;
  }

  async set(account: string, value: string): Promise<void> {
    await writeJsonFileAtomic(this.#path, { ...(await this.#read()), [account]: value }, 0o600);
  }

  async delete(account: string): Promise<void> {
    const remaining = Object.fromEntries(Object.entries(await this.#read()).filter(([key]) => key !== account));
    await writeJsonFileAtomic(this.#path, remaining, 0o600);
  }
}

export async function openSecretStore(configDir: string): Promise<SecretStore> {
  return (await LibsecretStore.available()) ? new LibsecretStore() : new FileSecretStore(configDir);
}
